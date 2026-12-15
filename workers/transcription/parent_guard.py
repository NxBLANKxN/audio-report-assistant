"""Release CUDA even when the API exits without running its shutdown handler."""
import os
import threading
import time


def watch_parent():
    parent = int(os.environ.get("TRANSCRIPTION_PARENT_PID", "0"))
    if not parent:
        return
    if os.name == "nt":
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.WaitForSingleObject.restype = wintypes.DWORD
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x00100000, False, parent)  # SYNCHRONIZE only.
        if not handle:
            raise RuntimeError("Cannot monitor API parent process")

        def wait():
            kernel.WaitForSingleObject(handle, 0xFFFFFFFF)
            kernel.CloseHandle(handle)
            os._exit(2)
    else:
        def wait():
            while os.getppid() == parent:
                time.sleep(1)
            os._exit(2)
    threading.Thread(target=wait, daemon=True).start()
