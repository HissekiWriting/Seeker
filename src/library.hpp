#pragma once
#include <json/json.h>
#include <sqlite3.h>
#include <string>

using Value = Json::Value;

class Library {
    sqlite3* db = nullptr;
    void execute(const char* sql);
    Value dispatch(const Value& input);
    Value search(const std::string& query);
    Value upsert(const Value& item, Json::Int64 seq, bool automatic);
public:
    explicit Library(const char* path);
    ~Library();
    Library(const Library&) = delete;
    Library& operator=(const Library&) = delete;
    Value run(const Value& input);
};
