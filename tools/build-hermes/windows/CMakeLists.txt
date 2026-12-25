# bakenative_hermes.dll: HermesBridge + BakeNativeHermes (the C ABI in bakenative_hermes.h) for Windows,
# linked against a prebuilt hermesvm.dll. Driven by tools/build-hermes/windows.ps1, which builds
# Hermes first and passes HERMES_OUT (the staged artifacts/windows/<arch> directory).
cmake_minimum_required(VERSION 3.20)
project(BakeNativeHermesWindows LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
# Same CRT as Hermes (CMake's default /MD): C++ exceptions and heap objects cross the DLL boundary.
set(CMAKE_MSVC_RUNTIME_LIBRARY "MultiThreaded$<$<CONFIG:Debug>:Debug>DLL")

if(NOT HERMES_OUT)
  message(FATAL_ERROR "pass -DHERMES_OUT=<native/hermes/artifacts/windows/x64>")
endif()
get_filename_component(BAKE_ROOT "${CMAKE_CURRENT_LIST_DIR}/../../.." ABSOLUTE)
set(HERMES_NATIVE "${BAKE_ROOT}/native/hermes")

add_library(hermesvm SHARED IMPORTED)
set_target_properties(hermesvm PROPERTIES
  IMPORTED_LOCATION "${HERMES_OUT}/hermesvm.dll"
  IMPORTED_IMPLIB "${HERMES_OUT}/hermesvm.lib"
  INTERFACE_INCLUDE_DIRECTORIES "${HERMES_OUT}/include")

# JSI's out-of-line code (jsi.cpp). JSI_EXPORT is empty on MSVC, so hermesvm.dll does not export
# it; the bridge links its own copy, as React Native for Windows does.
add_library(jsi STATIC IMPORTED)
set_target_properties(jsi PROPERTIES IMPORTED_LOCATION "${HERMES_OUT}/lib/jsi.lib")

add_library(bakenative_hermes SHARED
  "${HERMES_NATIVE}/HermesBridge/HermesBridge.cpp"
  "${HERMES_NATIVE}/BakeNativeHermes/bakenative_hermes.cpp")
target_include_directories(bakenative_hermes
  PUBLIC "${HERMES_NATIVE}/BakeNativeHermes/include"
  PRIVATE "${HERMES_NATIVE}/HermesBridge/include")
target_compile_definitions(bakenative_hermes PRIVATE BAKE_HERMES_BUILDING_DLL NOMINMAX WIN32_LEAN_AND_MEAN)
# /EHsc: JSI reports errors with C++ exceptions. /utf-8: sources are UTF-8.
target_compile_options(bakenative_hermes PRIVATE /EHsc /utf-8 /W3)
target_link_libraries(bakenative_hermes PRIVATE hermesvm jsi)

# C program that uses only the C ABI (no C++ headers).
add_executable(bakenative_hermes_smoke "${CMAKE_CURRENT_LIST_DIR}/smoke/smoke.c")
target_link_libraries(bakenative_hermes_smoke PRIVATE bakenative_hermes)

# C++ smoke for generated glue: a native view's commands (packages/core/src/views/generated/
# VideoViewJSI.h) over BakeNativeViews.h, settled from another thread through a JS-thread invoker.
add_executable(bakenative_views_smoke "${CMAKE_CURRENT_LIST_DIR}/smoke/views_smoke.cpp")
target_include_directories(bakenative_views_smoke PRIVATE
  "${HERMES_NATIVE}/BakeNativeJSI/include"
  "${BAKE_ROOT}/packages/core/src/views/generated")
target_compile_definitions(bakenative_views_smoke PRIVATE NOMINMAX)
target_compile_options(bakenative_views_smoke PRIVATE /EHsc /utf-8 /W3)
target_link_libraries(bakenative_views_smoke PRIVATE bakenative_hermes hermesvm jsi)

# The Intl provider alone over the system's icu.dll. hermesvm.dll has the same source inside.
set(INTL "${CMAKE_CURRENT_LIST_DIR}/../intl")
add_executable(bakenative_intl_smoke "${CMAKE_CURRENT_LIST_DIR}/smoke/intl_smoke.cpp" "${INTL}/bake_intl_windows.cpp")
target_include_directories(bakenative_intl_smoke PRIVATE "${INTL}")
target_compile_options(bakenative_intl_smoke PRIVATE /EHsc /utf-8 /W3)
