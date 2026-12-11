"""Read members of a large remote zip over HTTP range requests, without downloading it."""
import io
import urllib.request
import zipfile

UA = {"User-Agent": "Mozilla/5.0"}  # the 10x CDN refuses urllib's default agent


class RangeFile(io.RawIOBase):
    def __init__(self, url: str) -> None:
        self.url, self.pos = url, 0
        req = urllib.request.Request(url, method="HEAD", headers=UA)
        with urllib.request.urlopen(req) as r:
            self.size = int(r.headers["Content-Length"])

    def seekable(self) -> bool:
        return True

    def readable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, off: int, whence: int = 0) -> int:
        self.pos = {0: off, 1: self.pos + off, 2: self.size + off}[whence]
        return self.pos

    def read(self, n: int = -1) -> bytes:
        if n < 0 or self.pos + n > self.size:
            n = self.size - self.pos
        if n <= 0:
            return b""
        req = urllib.request.Request(self.url, headers={**UA, "Range": f"bytes={self.pos}-{self.pos + n - 1}"})
        with urllib.request.urlopen(req) as r:
            data = r.read()
        self.pos += len(data)
        return data

    def readinto(self, b) -> int:
        data = self.read(len(b))
        b[: len(data)] = data
        return len(data)


def open_zip(url: str, buffer: int = 1 << 20) -> zipfile.ZipFile:
    """A small buffer suits listing; a large one (16 MB+) suits extracting a member front to back."""
    return zipfile.ZipFile(io.BufferedReader(RangeFile(url), buffer_size=buffer))
