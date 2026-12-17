#include "library.hpp"
#include <algorithm>
#include <cctype>
#include <set>
#include <stdexcept>
#include <vector>

namespace {
using std::string;
using std::runtime_error;

class Statement {
    sqlite3_stmt* stmt = nullptr;
    sqlite3* db;
public:
    Statement(sqlite3* db, const char* sql, const std::vector<Value>& params = {}) : db(db) {
        if (sqlite3_prepare_v2(db, sql, -1, &stmt, nullptr) != SQLITE_OK)
            throw runtime_error(sqlite3_errmsg(db));
        int i = 0;
        for (const auto& v : params) {
            ++i;
            int rc = v.isIntegral() ? sqlite3_bind_int64(stmt, i, v.asInt64()) :
                sqlite3_bind_text(stmt, i, v.asCString(), -1, SQLITE_TRANSIENT);
            if (rc != SQLITE_OK) {
                sqlite3_finalize(stmt);
                throw runtime_error("SQL parameter error");
            }
        }
    }
    ~Statement() { sqlite3_finalize(stmt); }
    Statement(const Statement&) = delete;
    Statement& operator=(const Statement&) = delete;
    bool next() {
        int rc = sqlite3_step(stmt);
        if (rc == SQLITE_ROW) return true;
        if (rc != SQLITE_DONE) throw runtime_error(sqlite3_errmsg(db));
        return false;
    }
    Value row() {
        Value result(Json::objectValue);
        for (int i = 0; i < sqlite3_column_count(stmt); ++i) {
            auto& field = result[sqlite3_column_name(stmt, i)];
            if (sqlite3_column_type(stmt, i) == SQLITE_INTEGER)
                field = Json::Int64(sqlite3_column_int64(stmt, i));
            else if (sqlite3_column_type(stmt, i) != SQLITE_NULL)
                field = reinterpret_cast<const char*>(sqlite3_column_text(stmt, i));
        }
        return result;
    }
    Value all() {
        Value rows(Json::arrayValue);
        while (next()) rows.append(row());
        return rows;
    }
};

string field(const Value& in, const char* key, size_t max, bool optional = false) {
    auto v = in.get(key, "");
    if (!v.isString()) throw runtime_error("字段类型错误");
    string s = v.asString();
    if (s.size() > max || std::any_of(s.begin(), s.end(), [](unsigned char c){return c < 32;}))
        throw runtime_error("内容过长或包含控制字符");
    auto start = s.find_first_not_of(' ');
    if (start == string::npos) {
        if (optional) return "";
        throw runtime_error(string("请填写 ") + key);
    }
    return s.substr(start, s.find_last_not_of(' ') - start + 1);
}

void require(bool valid, const char* message) {
    if (!valid) throw runtime_error(message);
}

// Pre-tokenize identifiers and Chinese bigrams for SQLite's unicode61 tokenizer.
// Encode + and # as letters to keep C++, C# and C distinct.
string terms(const string& text, bool query) {
    std::set<string> words;
    string ascii, previous;
    auto flush = [&] {
        if (ascii.size() >= 2 && ascii.size() <= 64) words.insert(ascii);
        ascii.clear();
    };
    for (size_t i = 0; i < text.size() && words.size() < 96;) {
        unsigned char c = text[i++];
        if (c < 128) {
            previous.clear();
            if (std::isalnum(c)) ascii += char(std::tolower(c));
            else if (c == '+' && !ascii.empty()) ascii += "plus";
            else if (c == '#' && !ascii.empty()) ascii += "sharp";
            else flush();
        } else {
            flush();
            auto start = i - 1;
            while (i < text.size() && (text[i] & 0xc0) == 0x80) ++i;
            string ch = text.substr(start, i - start);
            if (ch >= "一" && ch <= "鿿") {
                if (!previous.empty()) words.insert(previous + ch);
                previous = ch;
            } else previous.clear();
        }
    }
    flush();
    string result;
    for (const auto& word : words) {
        if (!result.empty()) result += query ? " OR " : " ";
        result += query ? "\"" + word + "\"" : word;
    }
    return result;
}
}

void Library::execute(const char* sql) {
    if (sqlite3_exec(db, sql, nullptr, nullptr, nullptr) != SQLITE_OK)
        throw runtime_error(sqlite3_errmsg(db));
}

Library::Library(const char* path) {
    if (sqlite3_open(path, &db) != SQLITE_OK) {
        sqlite3_close(db);
        throw runtime_error("无法打开 Seeker 数据库");
    }
    sqlite3_busy_timeout(db, 150);
}

Library::~Library() { sqlite3_close(db); }

Value Library::run(const Value& input) {
    execute("BEGIN IMMEDIATE");
    try {
        execute(R"sql(
            CREATE TABLE IF NOT EXISTS settings(
                id INTEGER PRIMARY KEY, mode TEXT, generation INTEGER, model TEXT);
            INSERT OR IGNORE INTO settings VALUES(1,'off',0,'');
            CREATE TABLE IF NOT EXISTS pause(id INTEGER PRIMARY KEY);
            CREATE TABLE IF NOT EXISTS items(
                id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT, aliases TEXT,
                kind TEXT, detail TEXT, status TEXT, version INTEGER, updated INTEGER,
                UNIQUE(topic,kind,detail));
            CREATE VIRTUAL TABLE IF NOT EXISTS idx USING fts5(keywords);
            CREATE TABLE IF NOT EXISTS turns(
                key TEXT PRIMARY KEY, created INTEGER, generation INTEGER, state TEXT,
                stopped INTEGER DEFAULT 0);
        )sql");
        auto result = dispatch(input);
        execute("COMMIT");
        return result;
    } catch (...) {
        sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr);
        throw;
    }
}

Value Library::upsert(const Value& item, bool candidate) {
    string topic = field(item, "topic", 144);
    string aliases = field(item, "aliases", 240, true);
    string kind = field(item, "kind", 16);
    string detail = field(item, "detail", 360);
    string status = candidate ? "pending" : field(item, "status", 12);
    require(kind=="ability" || kind=="question" || kind=="interest" || kind=="preference", "未知类型");
    require(status=="active" || status=="pending" || status=="muted", "未知状态");
    string tokens = terms(topic + " " + aliases, false);
    require(!tokens.empty(), "主题或别名需要至少两个连续的汉字或英文字母");
    Value id = item.get("id", 0);
    require(id.isInt64(), "无效编号");
    if (candidate || id.asInt64() == 0) {
        if (candidate && Statement(db, "SELECT 1 FROM items WHERE topic=? AND kind=? AND detail=?",
                                    {topic,kind,detail}).next()) return Value();
        require(!Statement(db,"SELECT 1 FROM items LIMIT 1 OFFSET 1999").next(), "资料已达 2000 条上限");
        if (candidate && Statement(db,"SELECT 1 FROM items WHERE status='pending' LIMIT 1 OFFSET 199").next())
            throw runtime_error("待确认条目已满");
        Statement(db, "INSERT INTO items VALUES(NULL,?,?,?,?,?,1,unixepoch())",
                  {topic,aliases,kind,detail,status}).next();
        id = Json::Int64(sqlite3_last_insert_rowid(db));
    } else {
        require(item["version"].isInt64(), "缺少版本");
        Statement(db, "UPDATE items SET topic=?,aliases=?,kind=?,detail=?,status=?,"
            "version=version+1,updated=unixepoch() WHERE id=? AND version=?",
            {topic,aliases,kind,detail,status,id,item["version"]}).next();
        require(sqlite3_changes(db)==1, "资料已变更，请刷新");
        Statement(db,"DELETE FROM idx WHERE rowid=?",{id}).next();
    }
    if (status=="active")
        Statement(db,"INSERT INTO idx(rowid,keywords) VALUES(?,?)",{id,tokens}).next();
    return Statement(db,"SELECT * FROM items WHERE id=?",{id}).all()[0];
}

Value Library::search(const string& query) {
    Value chosen(Json::arrayValue);
    auto match = terms(query, true);
    if (match.empty()) return chosen;
    auto rows = Statement(db, R"sql(
        SELECT items.* FROM idx JOIN items ON items.id=idx.rowid
        WHERE idx MATCH ? AND status='active'
        ORDER BY rank, updated DESC, id DESC LIMIT 20
    )sql",{match}).all();
    string topic;
    for (const auto& row : rows) {
        if (row["kind"] != "preference") {
            topic = row["topic"].asString();
            break;
        }
    }
    if (topic.empty()) return chosen;
    int other = 0;
    bool pref = false;
    for (const auto& row : Statement(db,
         "SELECT * FROM items WHERE topic=? AND status='active' "
         "ORDER BY kind='question' DESC,updated DESC,id DESC",{topic}).all()) {
        if (row["kind"] == "preference") {
            if (pref) continue;
            pref = true;
        } else if (++other > 2) continue;
        chosen.append(row);
    }
    return chosen;
}

Value Library::dispatch(const Value& in) {
    string op = field(in,"op",16);
    Value out(Json::objectValue);
    auto config = Statement(db, "SELECT mode,model,generation FROM settings").all()[0];
    if (op=="view") {
        out["config"] = config;
        out["paused"] = Statement(db,"SELECT 1 FROM pause").next();
        out["items"] = Statement(db,"SELECT * FROM items ORDER BY updated DESC,id DESC").all();
        out["stats"] = Statement(db,"SELECT state,count(*) AS n,sum(stopped) AS stopped FROM turns "
            "WHERE created>unixepoch()-604800 AND state!='skipped' GROUP BY state").all();
    } else if (op=="pause") {
        require(in["paused"].isBool(), "缺少暂停状态");
        execute(in["paused"].asBool() ? "INSERT OR IGNORE INTO pause VALUES(1)" : "DELETE FROM pause");
    } else if (op=="settings") {
        string mode = field(in,"mode",12);
        require(mode=="off" || mode=="record" || mode=="simple" || mode=="deep", "未知模式");
        Statement(db,"UPDATE settings SET mode=?,model=?,generation=generation+1",
                  {mode,field(in,"model",120,true)}).next();
        execute("UPDATE turns SET state='cancelled' WHERE state='queued'");
        if (mode=="off") execute("DELETE FROM pause");
    } else if (op=="put" || op=="remove") {
        if (op=="put") out["item"] = upsert(in["item"],false);
        else {
            const auto& item = in["item"];
            require(item["id"].isInt64() && item["version"].isInt64(),"缺少编号或版本");
            Statement(db,"DELETE FROM items WHERE id=? AND version=?",{item["id"],item["version"]}).next();
            require(sqlite3_changes(db)==1,"资料已变更，请刷新");
            Statement(db,"DELETE FROM idx WHERE rowid=?",{item["id"]}).next();
        }
        // Invalidate suggestions still being generated before a manual correction.
        execute("UPDATE settings SET generation=generation+1; UPDATE turns SET state='cancelled' WHERE state='queued'");
    } else if (op=="preview") {
        out["items"] = search(field(in,"query",4096,true));
    } else if (op=="queued") {
        out["valid"] = config["mode"]!="off" && config["model"]==in["model"] &&
            Statement(db,"SELECT 1 FROM turns WHERE key=? AND generation=? AND state='queued' "
                         "AND created>=unixepoch()-300",{field(in,"key",80),config["generation"]}).next();
    } else if (op=="submit" || op=="stop" || op=="finish") {
        if (config["mode"]=="off") return out;
        auto key = field(in,"key",80);
        if (op=="stop") {
            Statement(db,"UPDATE turns SET stopped=1 WHERE key=?",{key}).next();
        } else if (op=="submit") {
            if (Statement(db, "SELECT 1 FROM pause").next()) {
                // Suppress retries of the skipped turn too. Only retain its digest.
                Statement(db, "INSERT OR IGNORE INTO turns(key,created,generation,state) VALUES(?,unixepoch(),?,'skipped')",
                          {key,config["generation"]}).next();
                if (sqlite3_changes(db)) execute("DELETE FROM pause");
                return out;
            }
            execute("UPDATE turns SET state='failed' WHERE state='queued' AND created<unixepoch()-300;"
                    "DELETE FROM turns WHERE created<unixepoch()-1209600;"
                    "DELETE FROM items WHERE status='pending' AND updated<unixepoch()-1209600;");
            Statement(db,"INSERT OR IGNORE INTO turns(key,created,generation,state) VALUES(?,unixepoch(),?,?)",
                      {key,config["generation"],in.get("eligible",false).asBool() ? "queued":"empty"}).next();
            if (!sqlite3_changes(db)) return out;
            out["config"] = config;
            if (config["mode"]!="record" && in.get("guide",false).asBool())
                out["items"] = search(field(in,"query",4096,true));
        } else {
            if (!Statement(db,"SELECT 1 FROM turns WHERE key=? AND generation=? AND state='queued' "
                             "AND created>=unixepoch()-300",{key,config["generation"]}).next()) return out;
            const auto& proposals = in["proposals"];
            require(proposals.isArray() && proposals.size()<=3,"候选数量错误");
            int added = 0;
            for (const auto& p : proposals) if (!upsert(p,true).isNull()) ++added;
            Statement(db,"UPDATE turns SET state=? WHERE key=?",
                      {in.get("failed",false).asBool() ? "failed" : added ? "added":"empty",key}).next();
            out["added"] = added;
        }
    } else throw runtime_error("未知操作");
    return out;
}
