"""Load Windows NVIDIA DLLs from this interpreter's installed packages."""
from contextlib import ExitStack, contextmanager
from importlib import metadata
import os
from pathlib import Path
import sys


@contextmanager
def gpu_dll_directories(custom_directory=""):
    if sys.platform != "win32":
        yield
        return
    if custom_directory:
        directories = [Path(custom_directory).resolve(strict=True)]
    else:
        directories = []
        for package, filename in (
            ("nvidia-cublas-cu12", "cublas64_12.dll"),
            ("nvidia-cudnn-cu12", "cudnn64_9.dll"),
        ):
            distribution = metadata.distribution(package)
            match = next((file for file in distribution.files or [] if file.name == filename), None)
            if match is None:
                raise FileNotFoundError(f"{package} does not contain {filename}")
            library = Path(distribution.locate_file(match)).resolve(strict=True)
            directories.append(library.parent)
    previous_path = os.environ.get("PATH")
    with ExitStack() as stack:
        for directory in directories:
            stack.enter_context(os.add_dll_directory(str(directory)))
        os.environ["PATH"] = os.pathsep.join([*(str(path) for path in directories), previous_path or ""])
        try:
            yield
        finally:
            if previous_path is None:
                os.environ.pop("PATH", None)
            else:
                os.environ["PATH"] = previous_path
