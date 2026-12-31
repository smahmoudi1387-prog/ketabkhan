#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::collections::HashMap;
use std::fs;
use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, SystemTime};

use tao::dpi::LogicalSize;
use tao::event::{Event, WindowEvent};
use tao::event_loop::{ControlFlow, EventLoopBuilder};
use tao::window::WindowBuilder;
use wry::http::{header, Response, StatusCode};
use wry::{WebContext, WebViewBuilder, WebViewBuilderExtWindows};

const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Debug)]
enum UserEvent {
    Reload,
}

struct LaunchConfig {
    dev_mode: bool,
    web_dir: PathBuf,
    data_dir: PathBuf,
}

fn parse_args() -> LaunchConfig {
    let args: Vec<String> = std::env::args().collect();
    let mut dev_mode = false;
    let mut explicit_web_dir: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {
        match args[i].as_str() {
            "--dev" => dev_mode = true,
            "--web-dir" => {
                if let Some(p) = args.get(i + 1) {
                    explicit_web_dir = Some(PathBuf::from(p));
                    i += 1;
                }
            }
            _ => {}
        }
        i += 1;
    }

    let web_dir = explicit_web_dir
        .filter(|p| p.join("index.html").is_file())
        .unwrap_or_else(resolve_web_dir);

    let local_app_data = std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);

    // نسخه نصبی و توسعه‌دهنده هر دو از یک پوشه پروفایل مشترک استفاده می‌کنند
    // تا هر کتاب، هایلایت یا یادداشتی در یکی اضافه شد در دیگری هم موجود باشد.
    let data_dir = local_app_data.join("KetabkhanPro").join("WebView2");
    let _ = fs::create_dir_all(&data_dir);

    LaunchConfig {
        dev_mode,
        web_dir,
        data_dir,
    }
}

fn resolve_web_dir() -> PathBuf {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let installed_web = exe_dir.join("web");
            if installed_web.join("index.html").is_file() {
                return installed_web;
            }
            if exe_dir.join("index.html").is_file() {
                return exe_dir.to_path_buf();
            }
            // Walk up for local dev builds inside desktop/target/...
            let mut cur = exe_dir.to_path_buf();
            for _ in 0..5 {
                if cur.join("index.html").is_file() {
                    return cur;
                }
                if !cur.pop() {
                    break;
                }
            }
        }
    }
    std::env::current_dir().unwrap_or_else(|_| PathBuf::from("."))
}

fn mime_for_path(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .as_deref()
    {
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("ico") => "image/x-icon",
        Some("pdf") => "application/pdf",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

fn safe_resolve_asset(root: &Path, uri_path: &str) -> Option<PathBuf> {
    let trimmed = uri_path.trim_start_matches('/');
    let rel = if trimmed.is_empty() { "index.html" } else { trimmed };
    let mut out = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            std::path::Component::Normal(seg) => out.push(seg),
            _ => return None,
        }
    }
    if out.is_file() {
        Some(out)
    } else {
        None
    }
}

fn open_external_url(url: &str) {
    if url.starts_with("https://") || url.starts_with("http://") {
        let _ = Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn();
    }
}

fn snapshot_mtimes(dir: &Path) -> HashMap<String, SystemTime> {
    let watched = ["index.html", "style.css", "schedule.js", "ai.js", "sync.js", "app.js"];
    let mut map = HashMap::new();
    for name in watched {
        if let Ok(meta) = fs::metadata(dir.join(name)) {
            if let Ok(modified) = meta.modified() {
                map.insert(name.to_string(), modified);
            }
        }
    }
    map
}

fn main() -> wry::Result<()> {
    let cfg = parse_args();

    let event_loop = EventLoopBuilder::<UserEvent>::with_user_event().build();
    let proxy = event_loop.create_proxy();

    let title = if cfg.dev_mode {
        "Ketabkhan Pro [DEV - Live Reload] — کتابخانه هوشمند"
    } else {
        "Ketabkhan Pro — کتابخانه هوشمند مطالعه و زبان"
    };

    let window = WindowBuilder::new()
        .with_title(title)
        .with_inner_size(LogicalSize::new(1240.0, 820.0))
        .with_min_inner_size(LogicalSize::new(420.0, 560.0))
        .build(&event_loop)
        .expect("Failed to create application window");

    let web_root = cfg.web_dir.clone();
    let mut web_context = WebContext::new(Some(cfg.data_dir.clone()));

    let webview = WebViewBuilder::with_web_context(&mut web_context)
        .with_devtools(cfg.dev_mode)
        .with_https_scheme(true)
        .with_custom_protocol("ketabkhan".into(), move |_webview_id, request| {
            let path = request.uri().path();
            if let Some(file_path) = safe_resolve_asset(&web_root, path) {
                if let Ok(bytes) = fs::read(&file_path) {
                    return Response::builder()
                        .status(StatusCode::OK)
                        .header(header::CONTENT_TYPE, mime_for_path(&file_path))
                        .header(header::CACHE_CONTROL, "no-store")
                        .body(bytes.into())
                        .unwrap();
                }
            }
            Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header(header::CONTENT_TYPE, "text/plain; charset=utf-8")
                .body(b"Not Found".to_vec().into())
                .unwrap()
        })
        .with_new_window_req_handler(|url| {
            if url.starts_with("blob:") || url.starts_with("https://ketabkhan.localhost") {
                true
            } else {
                open_external_url(&url);
                false
            }
        })
        .with_navigation_handler(|url| {
            if url.starts_with("https://ketabkhan.localhost")
                || url.starts_with("blob:")
                || url.starts_with("about:")
                || url.starts_with("data:")
            {
                true
            } else {
                open_external_url(&url);
                false
            }
        })
        .with_url("https://ketabkhan.localhost/index.html")
        .build(&window)?;

    if cfg.dev_mode {
        let watch_dir = cfg.web_dir.clone();
        std::thread::spawn(move || {
            let mut prev = snapshot_mtimes(&watch_dir);
            loop {
                std::thread::sleep(Duration::from_millis(350));
                let cur = snapshot_mtimes(&watch_dir);
                if cur != prev {
                    prev = cur;
                    let _ = proxy.send_event(UserEvent::Reload);
                }
            }
        });
    }

    event_loop.run(move |event, _, control_flow| {
        *control_flow = ControlFlow::Wait;
        match event {
            Event::UserEvent(UserEvent::Reload) => {
                let _ = webview.evaluate_script("window.location.reload()");
            }
            Event::WindowEvent {
                event: WindowEvent::CloseRequested,
                ..
            } => *control_flow = ControlFlow::Exit,
            _ => {}
        }
    });
}
