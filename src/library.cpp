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
            CREATE TABLE IF NOT EXISTS profile(
                id INTEGER PRIMARY KEY, mode TEXT, version INTEGER, epoch INTEGER, seq INTEGER);
            INSERT OR IGNORE INTO profile VALUES(1,'off',1,1,0);
            CREATE TABLE IF NOT EXISTS knowledge(
                id INTEGER PRIMARY KEY AUTOINCREMENT, topic TEXT, scope TEXT, aliases TEXT,
                kind TEXT, detail TEXT, status TEXT, level INTEGER, source TEXT, reason TEXT,
                version INTEGER, updated INTEGER, seq INTEGER, UNIQUE(topic,scope));
            CREATE VIRTUAL TABLE IF NOT EXISTS topics USING fts5(keywords);
            CREATE TABLE IF NOT EXISTS receipts(
                seq INTEGER PRIMARY KEY, project TEXT, turn TEXT, event TEXT UNIQUE, mode TEXT,
                epoch INTEGER, created INTEGER, state TEXT, initial INTEGER, ended TEXT DEFAULT '',
                lookups INTEGER DEFAULT 0, matches INTEGER DEFAULT 0, changed INTEGER DEFAULT 0,
                elapsed INTEGER DEFAULT 0, visible TEXT DEFAULT 'unknown');
            CREATE INDEX IF NOT EXISTS recent ON receipts(project,seq);
            CREATE INDEX IF NOT EXISTS by_turn ON receipts(project,turn);
            CREATE TABLE IF NOT EXISTS retired(topic TEXT,scope TEXT,seq INTEGER,PRIMARY KEY(topic,scope));
        )sql");
        auto result = dispatch(input);
        execute("COMMIT");
        return result;
    } catch (...) {
        sqlite3_exec(db, "ROLLBACK", nullptr, nullptr, nullptr);
        throw;
    }
}

Value Library::upsert(const Value& item, Json::Int64 seq, bool automatic) {
    auto topic = field(item,"topic",144);
    auto scope = field(item,"scope",180,true);
    auto aliases = field(item,"aliases",240,true);
    auto kind = field(item,"kind",16);
    auto detail = field(item,"detail",360);
    auto status = automatic ? string("active") : field(item,"status",12);
    auto source = automatic ? field(item,"source",16) : string("manual");
    auto reason = automatic ? field(item,"reason",240) : string("用户在仪表盘核定");
    require(kind=="ability" || kind=="question" || kind=="interest" || kind=="preference", "未知类型");
    require(status=="active" || status=="muted", "未知状态");
    auto level = item.get("level",0);
    require(level.isInt() && level.asInt()>=0 && level.asInt()<=3, "掌握等级无效");
    if (kind!="ability") level = 0;
    Value id = item.get("id",0);
    require(id.isInt64(),"无效编号");
    if (automatic) {
        require(source=="observed" || source=="correction", "无效依据");
        if (Statement(db,"SELECT 1 FROM retired WHERE topic=? AND scope=? AND seq>=?",{topic,scope,seq}).next())
            return Value();
        auto old = Statement(db,"SELECT * FROM knowledge WHERE topic=? AND scope=?",{topic,scope}).all();
        id = 0;
        if (!old.empty()) {
            const auto& prior = old[0];
            if (prior["seq"].asInt64()>=seq || prior["status"]=="muted" ||
                (prior["source"]=="manual" && source!="correction")) return Value();
            id = prior["id"];
            aliases = prior["aliases"].asString();
            if (source!="correction" && prior["kind"]=="ability") {
                if (kind=="question") return Value(); // Asking for a reminder is not a loss of skill.
                if (kind=="ability") {
                    int was=prior["level"].asInt();
                    level=std::clamp(level.asInt(),was-1,was+1);
                }
            }
        }
    }
    auto tokens=terms(topic+" "+scope+" "+aliases,false);
    require(!tokens.empty(),"请提供可检索的主题或具体范围");
    if (id.asInt64()==0) {
        require(!Statement(db,"SELECT 1 FROM knowledge LIMIT 1 OFFSET 1999").next(),"资料已达 2000 条上限");
        Statement(db,"INSERT INTO knowledge VALUES(NULL,?,?,?,?,?,?,?,?,?,1,unixepoch(),?)",
            {topic,scope,aliases,kind,detail,status,level,source,reason,seq}).next();
        id=Json::Int64(sqlite3_last_insert_rowid(db));
    } else {
        if (!automatic) {
            require(item["version"].isInt64(),"缺少版本");
            Statement(db,"INSERT OR REPLACE INTO retired SELECT topic,scope,? FROM knowledge WHERE id=? AND version=?",
                {seq,id,item["version"]}).next();
            require(sqlite3_changes(db)==1,"资料已变更，请刷新");
        }
        Statement(db,"UPDATE knowledge SET topic=?,scope=?,aliases=?,kind=?,detail=?,status=?,level=?,source=?,"
            "reason=?,version=version+1,updated=unixepoch(),seq=? WHERE id=?",
            {topic,scope,aliases,kind,detail,status,level,source,reason,seq,id}).next();
        Statement(db,"DELETE FROM topics WHERE rowid=?",{id}).next();
    }
    if (status=="active") Statement(db,"INSERT INTO topics(rowid,keywords) VALUES(?,?)",{id,tokens}).next();
    return Statement(db,"SELECT * FROM knowledge WHERE id=?",{id}).all()[0];
}

Value Library::search(const string& query) {
    auto match=terms(query,true);
    if (match.empty()) return Value(Json::arrayValue);
    return Statement(db,R"sql(
        SELECT id,topic,scope,kind,level,detail,version FROM topics JOIN knowledge ON knowledge.id=topics.rowid
        WHERE topics MATCH ? AND status='active'
        ORDER BY rank,source='correction' DESC,kind='question' DESC,seq DESC LIMIT 4
    )sql",{match}).all();
}

Value Library::dispatch(const Value& in) {
    auto op=field(in,"op",16);
    Value out(Json::objectValue);
    auto config=Statement(db,"SELECT mode,version,epoch,seq FROM profile").all()[0];
    auto mode=config["mode"].asString();
    bool guide=mode=="simple" || mode=="deep";
    auto nextSeq=[&]() {
        execute("UPDATE profile SET seq=seq+1");
        return config["seq"].asInt64()+1;
    };
    if (op=="init") {
        execute("UPDATE receipts SET state='interrupted' WHERE state='queued';DELETE FROM retired;");
        out["config"]=config;
    } else if (op=="view" || op=="status") {
        out["config"]=config;
        if (op=="status") return out;
        out["items"]=Statement(db,"SELECT * FROM knowledge ORDER BY seq DESC,id DESC").all();
        out["recent"]=Statement(db,"SELECT seq,created,mode,state,initial,ended,lookups,matches,changed,elapsed,visible "
            "FROM receipts WHERE project=? ORDER BY seq DESC LIMIT 30",{field(in,"project",80)}).all();
        out["last"]=Statement(db,"SELECT max(created) AS ts FROM receipts").all()[0]["ts"];
    } else if (op=="settings") {
        auto target=field(in,"mode",12);
        require(target=="off" || target=="record" || target=="simple" || target=="deep","未知模式");
        require(in["version"].isInt64() && in["version"].asInt64()==config["version"].asInt64(),"档位已经变更，请刷新");
        Statement(db,"UPDATE profile SET mode=?,version=version+1,epoch=epoch+?",{target,int(target=="off")}).next();
        if (target=="off") execute("UPDATE receipts SET state='cancelled' WHERE state='queued';DELETE FROM retired;");
        out["config"]=Statement(db,"SELECT mode,version,epoch FROM profile").all()[0];
    } else if (op=="put" || op=="remove") {
        auto seq=nextSeq();
        const auto& item=in["item"];
        if (op=="put") out["item"]=upsert(item,seq,false);
        else {
            require(item["id"].isInt64() && item["version"].isInt64(),"缺少编号或版本");
            Statement(db,"INSERT OR REPLACE INTO retired SELECT topic,scope,? FROM knowledge WHERE id=? AND version=?",
                {seq,item["id"],item["version"]}).next();
            require(sqlite3_changes(db)==1,"资料已变更，请刷新");
            Statement(db,"DELETE FROM knowledge WHERE id=?",{item["id"]}).next();
            Statement(db,"DELETE FROM topics WHERE rowid=?",{item["id"]}).next();
        }
        execute("DELETE FROM retired WHERE NOT EXISTS(SELECT 1 FROM receipts WHERE state='queued' AND seq<retired.seq)");
    } else if (op=="preview" || op=="lookup") {
        require(op=="preview" || guide,"当前档位不允许查询个人资料");
        out["items"]=search(field(in,"query",8192,true));
    } else if (op=="review") {
        auto verdict=field(in,"visible",12);
        require(verdict=="yes" || verdict=="no" || verdict=="unknown","未知标记");
        require(in["seq"].isInt64(),"缺少轮次");
        Statement(db,"UPDATE receipts SET visible=? WHERE seq=? AND project=?",
            {verdict,in["seq"],field(in,"project",80)}).next();
        require(sqlite3_changes(db)==1,"没有该轮次");
    } else if (op=="submit") {
        out["mode"]=mode;
        if (mode=="off") return out;
        if (guide) out["items"]=search(field(in,"query",8192,true));
        auto event=field(in,"event",80);
        if (Statement(db,"SELECT 1 FROM receipts WHERE event=?",{event}).next()) return out;
        execute("DELETE FROM receipts WHERE state!='queued' AND (created<unixepoch()-1209600 OR "
                "seq<=(SELECT max(seq) FROM receipts)-5000)");
        auto seq=nextSeq();
        Statement(db,"INSERT INTO receipts(seq,project,turn,event,mode,epoch,created,state,initial) "
                     "VALUES(?,?,?,?,?,?,unixepoch(),?,?)",
            {seq,field(in,"project",80),field(in,"turn",80),event,mode,config["epoch"],
             field(in,"state",20),int(out["items"].size())}).next();
        out["seq"]=seq;
    } else if (op=="stop" || op=="interrupt" || op=="trace") {
        if (mode=="off") return out;
        auto project=field(in,"project",80),turn=field(in,"turn",80);
        if (op=="trace") {
            require(in["matches"].isInt(),"缺少查询计数");
            Statement(db,"UPDATE receipts SET lookups=lookups+1,matches=matches+? WHERE seq=(SELECT max(seq) "
                "FROM receipts WHERE project=? AND turn=?)",{in["matches"],project,turn}).next();
        } else Statement(db,"UPDATE receipts SET ended=? WHERE project=? AND turn=?",{op,project,turn}).next();
    } else if (op=="finish") {
        if (mode=="off") return out;
        require(in["seq"].isInt64(),"缺少任务编号");
        auto seq=in["seq"].asInt64();
        if (!Statement(db,"SELECT 1 FROM receipts WHERE seq=? AND epoch=? AND state='queued'",
                       {seq,config["epoch"]}).next()) return out;
        auto state=field(in,"state",20);
        int n=0;
        if (state=="done") {
            const auto& items=in["items"];
            require(items.isArray() && items.size()<=4,"建议数量错误");
            for (const auto& item:items) if (!upsert(item,seq,true).isNull()) ++n;
            state=n ? "updated" : items.empty() ? "empty" : "superseded";
        }
        Statement(db,"UPDATE receipts SET state=?,changed=?,elapsed=? WHERE seq=?",
            {state,n,in.get("elapsed",0).asInt(),seq}).next();
        execute("DELETE FROM retired WHERE NOT EXISTS(SELECT 1 FROM receipts WHERE state='queued' AND seq<retired.seq)");
        out["changed"]=n;
    } else throw runtime_error("未知操作");
    return out;
}
