"""DLL discovery and cleanup tests; no GPU is required."""
from importlib import metadata
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch

from gpu_runtime import gpu_dll_directories


class GpuRuntimeTests(unittest.TestCase):
    def setUp(self):
        root = Path(__file__).resolve().parents[2] / "test-results" / "python-audio"
        root.mkdir(parents=True, exist_ok=True)
        temporary = tempfile.TemporaryDirectory(prefix="dll-", dir=root)
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def test_discovers_both_packages_and_restores_path_after_failure(self):
        distributions = {}
        expected = []
        for package, filename in (("nvidia-cublas-cu12", "cublas64_12.dll"), ("nvidia-cudnn-cu12", "cudnn64_9.dll")):
            directory = self.root / package
            directory.mkdir()
            library = directory / filename
            library.touch()
            distribution = MagicMock()
            distribution.files = [metadata.PackagePath(filename)]
            distribution.locate_file.return_value = library
            distributions[package] = distribution
            expected.append(str(directory.resolve()))
        with patch("gpu_runtime.sys.platform", "win32"), patch("gpu_runtime.metadata.distribution", side_effect=distributions.__getitem__), patch("gpu_runtime.os.add_dll_directory", create=True) as add, patch.dict(os.environ, {"PATH": "original"}):
            with self.assertRaisesRegex(RuntimeError, "transcription failed"):
                with gpu_dll_directories():
                    self.assertEqual([call.args[0] for call in add.call_args_list], expected)
                    self.assertEqual(os.environ["PATH"], os.pathsep.join([*expected, "original"]))
                    raise RuntimeError("transcription failed")
            self.assertEqual(os.environ["PATH"], "original")
            self.assertEqual(add.return_value.__exit__.call_count, 2)

    def test_explicit_override_does_not_require_packages(self):
        with patch("gpu_runtime.sys.platform", "win32"), patch("gpu_runtime.metadata.distribution") as distribution, patch("gpu_runtime.os.add_dll_directory", create=True) as add:
            with gpu_dll_directories(str(self.root)):
                add.assert_called_once_with(str(self.root.resolve()))
            distribution.assert_not_called()

    def test_missing_dll_fails_before_changing_path(self):
        distribution = MagicMock(files=[])
        before = os.environ.get("PATH")
        with patch("gpu_runtime.sys.platform", "win32"), patch("gpu_runtime.metadata.distribution", return_value=distribution):
            with self.assertRaisesRegex(FileNotFoundError, "cublas64_12.dll"):
                with gpu_dll_directories():
                    self.fail("Missing DLL must fail")
        self.assertEqual(os.environ.get("PATH"), before)

    def test_non_windows_does_not_modify_environment(self):
        before = os.environ.get("PATH")
        with patch("gpu_runtime.sys.platform", "linux"), patch("gpu_runtime.metadata.distribution") as distribution:
            with gpu_dll_directories():
                self.assertEqual(os.environ.get("PATH"), before)
            distribution.assert_not_called()
