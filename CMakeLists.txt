cmake_minimum_required(VERSION 3.21)
project(Seeker VERSION 0.3.0 LANGUAGES CXX)

find_package(SQLite3 REQUIRED)
find_package(jsoncpp CONFIG REQUIRED)
add_executable(seeker src/main.cpp src/library.cpp)
target_compile_features(seeker PRIVATE cxx_std_20)
target_link_libraries(seeker PRIVATE SQLite::SQLite3 JsonCpp::JsonCpp)
if(MSVC)
  target_compile_options(seeker PRIVATE /utf-8 /W4)
else()
  target_compile_options(seeker PRIVATE -Wall -Wextra -Wpedantic)
endif()

if(MINGW)
  # Codex can start from a desktop environment without the MSYS2 PATH.
  get_filename_component(compiler_dir "${CMAKE_CXX_COMPILER}" DIRECTORY)
  foreach(dll libgcc_s_seh-1 libstdc++-6 libwinpthread-1 libsqlite3-0 libjsoncpp-26)
    if(EXISTS "${compiler_dir}/${dll}.dll")
      add_custom_command(TARGET seeker POST_BUILD
        COMMAND ${CMAKE_COMMAND} -E copy_if_different
          "${compiler_dir}/${dll}.dll" "$<TARGET_FILE_DIR:seeker>" VERBATIM)
    endif()
  endforeach()
endif()

include(CTest)
if(BUILD_TESTING)
  find_program(NODE node REQUIRED)
  add_test(NAME integration COMMAND "${NODE}" --test "${CMAKE_SOURCE_DIR}/tests/integration.mjs")
  set_tests_properties(integration PROPERTIES ENVIRONMENT "SEEKER_BIN=$<TARGET_FILE:seeker>")
endif()
