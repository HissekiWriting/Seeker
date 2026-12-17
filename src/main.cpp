#include "library.hpp"
#include <iostream>
#include <stdexcept>

int main() {
    Value request, result;
    bool failed = false;
    try {
        std::string error;
        Json::CharReaderBuilder reader;
        reader["failIfExtra"] = true;
        if (!Json::parseFromStream(reader, std::cin, &request, &error) || !request.isObject())
            throw std::runtime_error("Invalid request");
        if (!request["database"].isString()) throw std::runtime_error("Missing database path");
        Library library(request["database"].asCString());
        result = library.run(request);
    } catch (const std::exception& e) {
        result["error"] = e.what();
        failed = true;
    }
    Json::StreamWriterBuilder writer;
    writer["indentation"] = "";
    writer["emitUTF8"] = true;
    std::cout << Json::writeString(writer, result) << '\n';
    return failed ? 1 : 0;
}
