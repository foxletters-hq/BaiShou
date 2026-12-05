# sqlite-vec 16 KB Page-Size Native Build

`expo-sqlite` 预置的 `android/vec/<abi>/vec.so`（`sqlite-vec v0.1.7-alpha.2`）使用旧版 4 KB（`0x1000`）ELF 对齐编译，在原生 16 KB 页大小 Android 设备上会导致 `dlopen` 失败并退化为 JS 余弦搜索，也会在 Android 16/17 调试构建及 Google Play 审核中触发 16 KB 对齐报错。

本目录通过 `apps/mobile/plugins/withAndroidSqliteVec16Kb.js` 接入 Android Gradle 构建：

1. 在构建期剔除 `:expo-sqlite` 预置的 4 KB `vec` 目录；
2. 使用当前 Android NDK 与 CMake 从官方 `sqlite-vec v0.1.7-alpha.2` 源码编译 16 KB 对齐（`Align 0x4000`）的 `vec.so`（且在 `arm64-v8a` 上开启 NEON SIMD 加速）。

## 上游源码声明

- `third_party/sqlite-vec.c` / `third_party/sqlite-vec.h`：来自 `asg017/sqlite-vec` `v0.1.7-alpha.2`（MIT / Apache-2.0 双许可）
- `third_party/sqlite3.h` / `third_party/sqlite3ext.h`：SQLite 官方公开头文件（Public Domain）
