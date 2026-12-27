//! One address, to read. Windows does the rest, with its proxy and its certificates.

use std::ffi::c_void;

use windows::core::{w, HSTRING, PCWSTR};
use windows::Win32::Networking::WinHttp::{
    WinHttpCloseHandle, WinHttpConnect, WinHttpOpen, WinHttpOpenRequest, WinHttpQueryHeaders, WinHttpReadData, WinHttpReceiveResponse,
    WinHttpSendRequest, WinHttpSetTimeouts, WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_FLAG_SECURE, WINHTTP_OPEN_REQUEST_FLAGS,
    WINHTTP_QUERY_CONTENT_LENGTH, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_STATUS_CODE,
};

/// Of each step and not of all of it: a slow line takes its time.
const PATIENCE: i32 = 30_000;

#[derive(Debug, PartialEq, Eq)]
struct Address<'a> {
    secure: bool,
    host: &'a str,
    port: u16,
    path: &'a str,
}

/// Only `https`. A test also has a server of its own in this PC.
fn address(url: &str, test: bool) -> Option<Address<'_>> {
    let (secure, rest) = match url.split_once("://")? {
        ("https", rest) => (true, rest),
        ("http", rest) if test && rest.starts_with("127.0.0.1:") => (false, rest),
        _ => return None,
    };
    let end = rest.find('/')?;
    let (host, port) = rest[..end].split_once(':').map_or(Some((&rest[..end], 443)), |(host, port)| Some((host, port.parse().ok()?)))?;
    (!host.is_empty()).then_some(Address { secure, host, port, path: &rest[end..] })
}

struct Handle(*mut c_void);
impl Handle {
    fn of(given: *mut c_void) -> Option<Handle> {
        (!given.is_null()).then_some(Handle(given))
    }
}
impl Drop for Handle {
    fn drop(&mut self) {
        let _ = unsafe { WinHttpCloseHandle(self.0) };
    }
}

/// Gives what is there piece by piece, until `take` says no. It goes where the server sends it, but never out of `https`.
pub fn get(url: &str, test: bool, mut take: impl FnMut(&[u8]) -> bool) -> Option<()> {
    let to = address(url, test)?;
    let flags = if to.secure { WINHTTP_FLAG_SECURE } else { WINHTTP_OPEN_REQUEST_FLAGS::default() };
    let none = PCWSTR::null();
    unsafe {
        let session = Handle::of(WinHttpOpen(w!("Lightsuite"), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, none, none, 0))?;
        WinHttpSetTimeouts(session.0, PATIENCE, PATIENCE, PATIENCE, PATIENCE).ok()?;
        let server = Handle::of(WinHttpConnect(session.0, &HSTRING::from(to.host), to.port, 0))?;
        let request = Handle::of(WinHttpOpenRequest(server.0, w!("GET"), &HSTRING::from(to.path), none, none, std::ptr::null(), flags))?;
        WinHttpSendRequest(request.0, None, None, 0, 0, 0).ok()?;
        WinHttpReceiveResponse(request.0, std::ptr::null_mut()).ok()?;
        let number = |what: u32| {
            let (mut number, mut size) = (0u32, 4u32);
            let what = what | WINHTTP_QUERY_FLAG_NUMBER;
            let found = WinHttpQueryHeaders(request.0, what, none, Some((&raw mut number).cast()), &mut size, std::ptr::null_mut());
            found.is_ok().then_some(number)
        };
        (number(WINHTTP_QUERY_STATUS_CODE)? == 200).then_some(())?;
        // To Windows, what was cut ends as what is whole.
        let (whole, mut got) = (number(WINHTTP_QUERY_CONTENT_LENGTH), 0);
        let mut piece = vec![0u8; 1 << 16];
        loop {
            let mut read = 0;
            WinHttpReadData(request.0, piece.as_mut_ptr().cast(), piece.len() as u32, &mut read).ok()?;
            if read == 0 {
                return whole.is_none_or(|whole| whole == got).then_some(());
            }
            got += read;
            take(&piece[..read as usize]).then_some(())?;
        }
    }
}

#[cfg(test)]
pub mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;
    use std::sync::{Arc, Mutex};

    /// A server in this PC that says what it is told for each path, and what it was asked.
    pub struct Server {
        pub at: String,
        pub asked: Arc<Mutex<Vec<String>>>,
    }
    impl Server {
        /// The answers are whole, with their first line.
        pub fn new(answer: impl Fn(&str) -> Vec<u8> + Send + 'static) -> Server {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let at = format!("http://{}", listener.local_addr().unwrap());
            let asked = Arc::new(Mutex::new(Vec::new()));
            let list = asked.clone();
            std::thread::spawn(move || {
                for mut stream in listener.incoming().map_while(Result::ok) {
                    let mut text = Vec::new();
                    let mut piece = [0; 1024];
                    while !text.windows(4).any(|end| end == b"\r\n\r\n") {
                        match stream.read(&mut piece) {
                            Ok(size) if size > 0 => text.extend(&piece[..size]),
                            _ => break,
                        }
                    }
                    let path = String::from_utf8_lossy(&text).split(' ').nth(1).unwrap_or_default().to_string();
                    list.lock().unwrap().push(path.clone());
                    let _ = stream.write_all(&answer(&path));
                }
            });
            Server { at, asked }
        }
    }
    pub fn fine(body: &[u8]) -> Vec<u8> {
        [format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n", body.len()).as_bytes(), body].concat()
    }

    #[test]
    fn only_https_except_in_a_test() {
        let github = Address { secure: true, host: "github.com", port: 443, path: "/a/b?c" };
        assert_eq!(address("https://github.com/a/b?c", false), Some(github));
        assert_eq!(address("https://github.com:8443/", false).unwrap().port, 8443);
        let own = "http://127.0.0.1:81/a";
        assert!(address(own, true).is_some_and(|a| !a.secure && a.port == 81) && address(own, false).is_none());
        for odd in ["http://github.com/a", "file:///c:/a", "github.com/a", "https://github.com", "https:///a", "https://a:b/", ""] {
            assert_eq!(address(odd, true), None, "{odd}");
        }
    }

    #[test]
    fn reads_what_is_there_wherever_it_is_sent() {
        let body = vec![7u8; 300_000];
        let long = body.clone();
        let server = Server::new(move |path| match path {
            "/there" => fine(&long),
            "/moved" => b"HTTP/1.1 302 Found\r\nLocation: /there\r\nContent-Length: 0\r\nConnection: close\r\n\r\n".to_vec(),
            // Says more than it gives.
            "/cut" => fine(&long)[..200_000].to_vec(),
            _ => b"HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\nno".to_vec(),
        });
        let read = |path: &str| {
            let mut all = Vec::new();
            get(&format!("{}{path}", server.at), true, |piece| {
                all.extend(piece);
                true
            })
            .map(|()| all)
        };
        assert_eq!(read("/there").as_ref(), Some(&body));
        assert_eq!(read("/moved").as_ref(), Some(&body));
        assert_eq!((read("/cut"), read("/none")), (None, None));
        // Whoever reads says when it is enough.
        assert_eq!(get(&format!("{}/there", server.at), true, |_| false), None);
        assert_eq!(get("http://127.0.0.1:9/", true, |_| true), None);
    }
}
