cmake_minimum_required(VERSION 3.22.1)
project(baishou_sqlite_vec C)

# 从官方 sqlite-vec v0.1.7-alpha.2 源码构建 Android 16 KB 页面对齐的 vec.so
# 供 expo-sqlite 运行时动态加载，并在 arm64-v8a 上启用 NEON SIMD 向量加速
add_library(vec SHARED
  ${CMAKE_CURRENT_SOURCE_DIR}/third_party/sqlite-vec.c
)

target_include_directories(vec PRIVATE
  ${CMAKE_CURRENT_SOURCE_DIR}/third_party
)

set_target_properties(vec PROPERTIES
  PREFIX ""
  OUTPUT_NAME "vec"
)

target_compile_options(vec PRIVATE -O3)

if(ANDROID_ABI STREQUAL "arm64-v8a")
  target_compile_definitions(vec PRIVATE SQLITE_VEC_ENABLE_NEON=1)
endif()

target_link_libraries(vec PRIVATE m)

target_link_options(vec PRIVATE
  "-Wl,-z,max-page-size=16384"
  "-Wl,-z,common-page-size=16384"
)
