# C/C++ Debugging Tips

**C/C++-SPECIFIC GUIDANCE:**

## Prerequisites:
- Use C/C++ extension for VS Code (by Microsoft)
- For native Windows MSVC builds, use the Visual Studio Windows Debugger (`cppvsdbg`) and build with PDB symbols.
- For GDB or LLDB, use `cppdbg`, install the corresponding debugger, and build with `-g`.
- Set breakpoints in `.c`, `.cpp`, `.cc`, `.h`, `.hpp` files

## C/C++-Specific Best Practices:
- **Compilation:** Build with debug symbols and disable optimizations for easier stepping: `/Zi` and `/Od` with MSVC plus linker `/DEBUG`, or `-g -O0` with GCC or Clang using GDB or LLDB.
- **Memory Issues:** Watch for buffer overflows, memory leaks, and dangling pointers
- **Pointers:** Carefully inspect pointer values and dereferenced contents
- **Stack Frames:** Use call stack to trace function calls and local variables
- **Core Dumps:** Enable core dumps for post-mortem debugging of crashes

## Common C++ Debug Configurations:

### Visual Studio Windows Debugger (MSVC):
Add this entry to `configurations` in `.vscode/launch.json`. Replace `program`
with the path to the built `.exe`, and build it with matching PDB symbols
before launching.

```json
{
    "name": "Debug with MSVC",
    "type": "cppvsdbg",
    "request": "launch",
    "program": "${workspaceFolder}\\build\\Debug\\app.exe",
    "cwd": "${workspaceFolder}"
}
```

In the VS Code host, use `start_debugging` with `configurationName` set to
`Debug with MSVC`, along with the source file path and workspace directory.
The automatic C/C++ launch still defaults to `cppdbg`; do not add `MIMode` or
`miDebuggerPath` to a `cppvsdbg` configuration. The standalone CLI does not
read VS Code's `launch.json`.

See the [VS Code C/C++ launch reference](https://code.visualstudio.com/docs/cpp/launch-json-reference)
for Windows debugger options.

### GDB (Linux/Windows with MinGW):
```json
{
    "type": "cppdbg",
    "request": "launch",
    "name": "Debug with GDB",
    "program": "${fileDirname}/${fileBasenameNoExtension}",
    "args": [],
    "stopAtEntry": false,
    "cwd": "${fileDirname}",
    "environment": [],
    "externalConsole": false,
    "MIMode": "gdb",
    "setupCommands": [
        {
            "description": "Enable pretty-printing for gdb",
            "text": "-enable-pretty-printing",
            "ignoreFailures": true
        }
    ]
}
```

### LLDB (macOS):
```json
{
    "type": "cppdbg",
    "request": "launch",
    "name": "Debug with LLDB",
    "program": "${fileDirname}/${fileBasenameNoExtension}",
    "args": [],
    "stopAtEntry": false,
    "cwd": "${fileDirname}",
    "environment": [],
    "externalConsole": false,
    "MIMode": "lldb"
}
```

## Debugging Tips:
- Use `printf()` or `std::cout` for quick debugging
- Watch for uninitialized variables
- Check array bounds carefully
- Be aware of undefined behavior from pointer arithmetic
- Use address sanitizer (`-fsanitize=address`) to detect memory errors
- Use valgrind for memory leak detection (Linux)

## Common Issues:
- **"Unable to start debugging":** Ensure executable is compiled with debug symbols
- **Missing symbols:** With MSVC, rebuild with PDB symbols and make sure the PDB matches the executable. With GDB or LLDB, rebuild with `-g`.
- **Breakpoints grayed out:** Source file doesn't match compiled binary - rebuild
- **Segmentation fault:** Use backtrace to find the crashing line, check pointer operations
- **Optimized away variables:** Use `/Od` for MSVC or `-O0` for GCC/Clang to disable optimizations

## Cortex-Debug restart hangs

Cortex-Debug v1.12.1 can reset the target without acknowledging the DAP `restart`
request. Its [successful restart handler](https://github.com/Marus/cortex-debug/blob/652d042da96d51b8f4b13d42d2e74df8efc1e28f/src/gdb.ts#L1543-L1612)
resolves an internal promise but never sends the response VS Code awaits.
DebugMCP bounds that wait using `debugmcp.timeoutInSeconds` and reports a timeout,
not a false success based on a continued/stopped event.

After a restart timeout, inspect `get_debug_status` and the Debug Console before
retrying: the device may already have reset, and timing out does not cancel the
request. Do not automatically reset it again or tear down an embedded session.
For diagnosis, record the installed Cortex-Debug and VS Code versions and enable
`"showDevDebugOutput": "vscode"` in the launch configuration for a subsequent
reproduction. Look for a `restart` request and its matching response, and sanitize
logs before sharing them.

Do not assume every Cortex-Debug version uses this path. Newer upstream code
[disables DAP restart](https://github.com/Marus/cortex-debug/commit/6236742f20884c5cb57b4e7f24394b3a942cd4f5)
in favor of VS Code's session teardown/relaunch. A timeout safeguards the client;
it does not repair a missing response in the adapter.

## Memory Debugging:
- **Valgrind:** `valgrind --leak-check=full ./program`
- **Address Sanitizer:** Compile with `-fsanitize=address -fno-omit-frame-pointer`
- **Watch expressions:** Monitor pointer values and array indices during stepping
