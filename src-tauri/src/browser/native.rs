//! What a browser tab needs from the platform's own webview, beyond what
//! Tauri offers: screenshots, the page's history state, DevTools.
//!
//! Windows (WebView2) and macOS (WKWebView) have all of it. Elsewhere
//! screenshots and history state are still to do: tabs work, but freeze blank
//! under menus, and `browser_screenshot` and picking an element's picture are
//! refused.

use tauri::Webview;

/// A screenshot to take.
#[derive(Debug, Clone, Copy, Default)]
pub struct Shot {
    /// The whole page, not just what's scrolled into view.
    pub full_page: bool,
    /// JPEG (smaller, quicker) rather than PNG.
    pub jpeg: bool,
    /// Only this part of the page, in CSS pixels from the document's corner.
    pub clip: Option<Clip>,
    /// Pixels per CSS pixel, when not the tab's own (a page scaled down to
    /// fit its panel is still pictured at full size).
    pub scale: Option<f64>,
}

#[derive(Debug, Clone, Copy)]
pub struct Clip {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

/// Whether [`attach`] reports the history state; without it Back and Forward
/// are always offered.
pub const HISTORY: bool = cfg!(any(windows, target_os = "macos"));

/// A key pressed in a tab's page, with the modifiers held: its name as
/// shortcuts are written in the settings (`W`, `1`, `,`, `F5`, `Tab`, `Up`).
#[derive(Debug, Clone)]
pub struct KeyPress {
    pub key: &'static str,
    /// `Mod`: Cmd on macOS, Ctrl elsewhere.
    pub mod_key: bool,
    /// Control on macOS, where it isn't `Mod`; never set elsewhere.
    pub ctrl: bool,
    pub alt: bool,
    pub shift: bool,
    /// Held down: this is the key repeating.
    pub repeat: bool,
}

/// Whether [`screenshot`] works here.
pub const SCREENSHOTS: bool = cfg!(any(windows, target_os = "macos"));

pub use imp::*;

#[cfg(windows)]
mod imp {
    use std::sync::{Arc, Mutex};
    use std::time::Duration;

    use base64::Engine as _;
    use serde_json::{Value, json};
    use tokio::sync::oneshot;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_KEY_EVENT_KIND, COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN,
        COREWEBVIEW2_PHYSICAL_KEY_STATUS, ICoreWebView2, ICoreWebView2AcceleratorKeyPressedEventArgs,
    };
    use webview2_com::{
        AcceleratorKeyPressedEventHandler, CallDevToolsProtocolMethodCompletedHandler, HistoryChangedEventHandler, take_pwstr,
    };
    use windows_core::{BOOL, HSTRING, PWSTR};

    use super::*;
    use crate::err;

    /// The tallest full-page screenshot, in CSS pixels.
    const MAX_PAGE_HEIGHT: f64 = 12_000.0;

    /// Turns DevTools on for the tab and calls `on_history(url, can_go_back,
    /// can_go_forward)` whenever its history changes (in-page navigations too).
    pub fn attach(webview: &Webview, on_history: impl Fn(String, bool, bool) + Send + 'static) {
        let _ = webview.with_webview(move |platform| unsafe {
            let Ok(core) = platform.controller().CoreWebView2() else {
                return;
            };
            if let Ok(settings) = core.Settings() {
                let _ = settings.SetAreDevToolsEnabled(true);
            }
            let handler = HistoryChangedEventHandler::create(Box::new(move |core: Option<ICoreWebView2>, _| {
                if let Some(core) = core {
                    let (mut back, mut forward) = (BOOL::default(), BOOL::default());
                    core.CanGoBack(&mut back)?;
                    core.CanGoForward(&mut forward)?;
                    let mut source = PWSTR::null();
                    core.Source(&mut source)?;
                    on_history(take_pwstr(source), back.as_bool(), forward.as_bool());
                }
                Ok(())
            }));
            let mut token = 0;
            let _ = core.add_HistoryChanged(&handler, &mut token);
        });
    }

    #[link(name = "user32")]
    unsafe extern "system" {
        fn GetKeyState(virtual_key: i32) -> i16;
    }

    /// A virtual-key code's name, for the keys a shortcut can use.
    fn key_name(virtual_key: u32) -> Option<&'static str> {
        const LETTERS: [&str; 26] = [
            "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X",
            "Y", "Z",
        ];
        const DIGITS: [&str; 10] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
        const FUNCTION: [&str; 12] = ["F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12"];
        Some(match virtual_key {
            0x30..=0x39 => DIGITS[(virtual_key - 0x30) as usize],
            0x41..=0x5A => LETTERS[(virtual_key - 0x41) as usize],
            0x70..=0x7B => FUNCTION[(virtual_key - 0x70) as usize],
            0x08 => "Backspace",
            0x09 => "Tab",
            0x0D => "Enter",
            0x1B => "Escape",
            0x20 => "Space",
            0x21 => "PageUp",
            0x22 => "PageDown",
            0x23 => "End",
            0x24 => "Home",
            0x25 => "Left",
            0x26 => "Up",
            0x27 => "Right",
            0x28 => "Down",
            0x2E => "Delete",
            0xBA => ";",
            0xBB => "=",
            0xBC => ",",
            0xBD => "-",
            0xBE => ".",
            0xBF => "/",
            0xC0 => "`",
            0xDB => "[",
            0xDC => "\\",
            0xDD => "]",
            0xDE => "'",
            _ => return None,
        })
    }

    /// Calls `on_key` for each shortcut-like key pressed while the tab's page
    /// has the keyboard (with Ctrl or Alt, or a function key), before the
    /// page sees it; true keeps it from the page.
    pub fn watch_keys(webview: &Webview, on_key: impl Fn(KeyPress) -> bool + Send + 'static) {
        let _ = webview.with_webview(move |platform| unsafe {
            let handler = AcceleratorKeyPressedEventHandler::create(Box::new(
                move |_, args: Option<ICoreWebView2AcceleratorKeyPressedEventArgs>| {
                    let Some(args) = args else {
                        return Ok(());
                    };
                    let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                    args.KeyEventKind(&mut kind)?;
                    if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                        return Ok(());
                    }
                    let mut status = COREWEBVIEW2_PHYSICAL_KEY_STATUS::default();
                    args.PhysicalKeyStatus(&mut status)?;
                    let mut virtual_key = 0;
                    args.VirtualKey(&mut virtual_key)?;
                    let Some(key) = key_name(virtual_key) else {
                        return Ok(());
                    };
                    let held = |virtual_key: i32| GetKeyState(virtual_key) < 0;
                    let press = KeyPress {
                        key,
                        mod_key: held(0x11),
                        ctrl: false,
                        alt: held(0x12),
                        shift: held(0x10),
                        repeat: status.WasKeyDown.as_bool(),
                    };
                    if on_key(press) {
                        args.SetHandled(true)?;
                    }
                    Ok(())
                },
            ));
            let mut token = 0;
            let _ = platform.controller().add_AcceleratorKeyPressed(&handler, &mut token);
        });
    }

    fn with_core(webview: &Webview, run: impl FnOnce(ICoreWebView2) + Send + 'static) {
        let _ = webview.with_webview(move |platform| unsafe {
            if let Ok(core) = platform.controller().CoreWebView2() {
                run(core);
            }
        });
    }

    pub fn back(webview: &Webview) {
        with_core(webview, |core| unsafe {
            let _ = core.GoBack();
        });
    }

    pub fn forward(webview: &Webview) {
        with_core(webview, |core| unsafe {
            let _ = core.GoForward();
        });
    }

    pub fn stop(webview: &Webview) {
        with_core(webview, |core| unsafe {
            let _ = core.Stop();
        });
    }

    pub fn devtools(webview: &Webview) {
        with_core(webview, |core| unsafe {
            let _ = core.OpenDevToolsWindow();
        });
    }

    /// Calls a Chrome DevTools Protocol method on the tab.
    async fn cdp(webview: &Webview, method: &str, params: Value) -> Result<Value, String> {
        let (tx, rx) = oneshot::channel::<Result<String, String>>();
        let tx = Arc::new(Mutex::new(Some(tx)));
        let answer = move |tx: &Mutex<Option<oneshot::Sender<_>>>, result| {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(result);
            }
        };
        let (method, params) = (method.to_owned(), params.to_string());
        let failed = Arc::clone(&tx);
        webview
            .with_webview(move |platform| unsafe {
                let done = Arc::clone(&tx);
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, json| {
                    answer(&done, result.map(|()| json).map_err(|e| e.message()));
                    Ok(())
                }));
                let called = platform.controller().CoreWebView2().and_then(|core| {
                    core.CallDevToolsProtocolMethod(&HSTRING::from(method), &HSTRING::from(params), &handler)
                });
                if let Err(e) = called {
                    answer(&tx, Err(e.message()));
                }
            })
            .map_err(|e| {
                drop(failed);
                e.to_string()
            })?;
        let json = tokio::time::timeout(Duration::from_secs(20), rx)
            .await
            .map_err(|_| "The page didn't answer in time.".to_owned())?
            .map_err(|_| "The tab closed.".to_owned())??;
        serde_json::from_str(&json).map_err(err)
    }

    /// The tab's picture: PNG or JPEG bytes. It must be shown (or parked off
    /// screen): a hidden webview paints nothing.
    pub async fn screenshot(webview: &Webview, shot: Shot) -> Result<Vec<u8>, String> {
        let mut params = if shot.jpeg {
            json!({ "format": "jpeg", "quality": 82 })
        } else {
            json!({ "format": "png" })
        };
        let clip = match shot.clip {
            Some(clip) => Some(clip),
            None if shot.full_page => {
                let metrics = cdp(webview, "Page.getLayoutMetrics", json!({})).await?;
                let size = &metrics["cssContentSize"];
                Some(Clip {
                    x: 0.0,
                    y: 0.0,
                    width: size["width"].as_f64().unwrap_or(0.0),
                    height: size["height"].as_f64().unwrap_or(0.0).min(MAX_PAGE_HEIGHT),
                })
            }
            None => None,
        };
        if let Some(clip) = clip.filter(|c| c.width >= 1.0 && c.height >= 1.0) {
            params["captureBeyondViewport"] = json!(true);
            let scale = shot.scale.unwrap_or(1.0);
            params["clip"] = json!({ "x": clip.x, "y": clip.y, "width": clip.width, "height": clip.height, "scale": scale });
        }
        let shot = cdp(webview, "Page.captureScreenshot", params).await?;
        let data = shot["data"].as_str().ok_or("The page gave no picture.")?;
        base64::engine::general_purpose::STANDARD.decode(data).map_err(err)
    }
}

#[cfg(target_os = "macos")]
mod imp {
    use std::cell::{Cell, RefCell};
    use std::ffi::c_void;
    use std::ptr::{self, NonNull};
    use std::time::Duration;

    use block2::RcBlock;
    use objc2::rc::{Retained, Weak};
    use objc2::runtime::{AnyObject, Sel};
    use objc2::{AllocAnyThread, DefinedClass, MainThreadMarker, MainThreadOnly, define_class, msg_send, sel};
    use objc2_app_kit::{
        NSBitmapImageFileType, NSBitmapImageRep, NSBitmapImageRepPropertyKey, NSColor, NSDeviceRGBColorSpace, NSEvent, NSEventMask,
        NSEventModifierFlags, NSGraphicsContext, NSImage, NSImageCompressionFactor, NSPDFImageRep, NSRectFill, NSView,
    };
    use objc2_core_foundation::{CGPoint, CGRect, CGSize};
    use objc2_foundation::{
        NSData, NSDictionary, NSError, NSKeyValueObservingOptions, NSNumber, NSObject, NSObjectNSKeyValueCoding, NSObjectNSKeyValueObserverRegistration,
        NSObjectProtocol, NSString, ns_string,
    };
    use objc2_web_kit::{WKPDFConfiguration, WKSnapshotConfiguration, WKWebView};
    use serde_json::Value;
    use tokio::sync::oneshot;

    use super::*;
    use crate::err;

    /// The tallest full-page screenshot, in CSS pixels.
    const MAX_PAGE_HEIGHT: f64 = 12_000.0;

    /// Runs `run` on the main thread with the tab's WKWebView.
    fn with_wk(webview: &Webview, run: impl FnOnce(&WKWebView) + Send + 'static) -> Result<(), String> {
        webview
            .with_webview(move |platform| {
                // SAFETY: on macOS the platform webview is a WKWebView, and
                // this runs on the main thread, where it lives.
                let wk = unsafe { &*platform.inner().cast::<WKWebView>() };
                run(wk);
            })
            .map_err(err)
    }

    unsafe extern "C" {
        fn objc_setAssociatedObject(object: *const AnyObject, key: *const c_void, value: *const AnyObject, policy: usize);
    }

    /// `OBJC_ASSOCIATION_RETAIN_NONATOMIC`.
    const RETAIN: usize = 1;
    /// What keeps a tab's history observer alive: as long as its webview.
    static OBSERVER_KEY: u8 = 0;

    /// The keys whose changes are the history changing.
    const HISTORY_KEYS: [&str; 3] = ["URL", "canGoBack", "canGoForward"];

    struct HistoryIvars {
        on_history: Box<dyn Fn(String, bool, bool)>,
        /// What was last reported, so a navigation's several changes are told once each.
        last: RefCell<Option<(String, bool, bool)>>,
    }

    define_class!(
        // SAFETY: NSObject has no subclassing requirements, and the class
        // doesn't implement Drop.
        #[unsafe(super(NSObject))]
        #[thread_kind = MainThreadOnly]
        #[ivars = HistoryIvars]
        struct HistoryObserver;

        impl HistoryObserver {
            #[unsafe(method(observeValueForKeyPath:ofObject:change:context:))]
            fn observe(&self, _key: *mut NSString, object: *mut AnyObject, _change: *mut NSDictionary, _context: *mut c_void) {
                // SAFETY: only ever registered on a WKWebView.
                let Some(wk) = (unsafe { object.cast::<WKWebView>().as_ref() }) else {
                    return;
                };
                let now = unsafe {
                    let url = wk.URL().and_then(|u| u.absoluteString()).map(|s| s.to_string()).unwrap_or_default();
                    (url, wk.canGoBack(), wk.canGoForward())
                };
                // A page with no URL yet (opening, or gone): nothing to tell.
                if now.0.is_empty() {
                    return;
                }
                let ivars = self.ivars();
                if ivars.last.borrow().as_ref() == Some(&now) {
                    return;
                }
                *ivars.last.borrow_mut() = Some(now.clone());
                (ivars.on_history)(now.0, now.1, now.2);
            }
        }

        unsafe impl NSObjectProtocol for HistoryObserver {}
    );

    /// Turns DevTools on for the tab and calls `on_history(url, can_go_back,
    /// can_go_forward)` whenever its history changes (in-page navigations too).
    pub fn attach(webview: &Webview, on_history: impl Fn(String, bool, bool) + Send + 'static) {
        let _ = with_wk(webview, move |wk| unsafe {
            // The Web Inspector, in release builds too: Inspect Element, and
            // what `devtools` opens.
            let prefs = wk.configuration().preferences();
            prefs.setValue_forKey(Some(&NSNumber::new_bool(true)), ns_string!("developerExtrasEnabled"));
            if wk.respondsToSelector(sel!(setInspectable:)) {
                wk.setInspectable(true);
            }

            let mtm = MainThreadMarker::new_unchecked();
            let observer = HistoryObserver::alloc(mtm).set_ivars(HistoryIvars { on_history: Box::new(on_history), last: RefCell::new(None) });
            let observer: Retained<HistoryObserver> = msg_send![super(observer), init];
            for key in HISTORY_KEYS {
                wk.addObserver_forKeyPath_options_context(&observer, &NSString::from_str(key), NSKeyValueObservingOptions::empty(), ptr::null_mut());
            }
            objc_setAssociatedObject(
                (wk as *const WKWebView).cast(),
                (&raw const OBSERVER_KEY).cast(),
                Retained::as_ptr(&observer).cast(),
                RETAIN,
            );
        });
    }

    type OnKey = Box<dyn Fn(KeyPress) -> bool>;

    thread_local! {
        /// The tabs watching their keys, and the one monitor that hears them.
        static WATCHING: RefCell<Vec<(Weak<WKWebView>, OnKey)>> = const { RefCell::new(Vec::new()) };
        static MONITOR: Cell<bool> = const { Cell::new(false) };
    }

    /// A virtual key code's name, for keys that don't type a character.
    fn named_key(code: u16) -> Option<&'static str> {
        Some(match code {
            0x24 | 0x4C => "Enter",
            0x30 => "Tab",
            0x31 => "Space",
            0x33 => "Backspace",
            0x35 => "Escape",
            0x75 => "Delete",
            0x73 => "Home",
            0x77 => "End",
            0x74 => "PageUp",
            0x79 => "PageDown",
            0x7B => "Left",
            0x7C => "Right",
            0x7D => "Down",
            0x7E => "Up",
            _ => return None,
        })
    }

    fn function_key(code: u16) -> Option<&'static str> {
        Some(match code {
            0x7A => "F1",
            0x78 => "F2",
            0x63 => "F3",
            0x76 => "F4",
            0x60 => "F5",
            0x61 => "F6",
            0x62 => "F7",
            0x64 => "F8",
            0x65 => "F9",
            0x6D => "F10",
            0x67 => "F11",
            0x6F => "F12",
            _ => return None,
        })
    }

    /// The character key's name, as the keyboard layout types it unshifted.
    fn character_key(event: &NSEvent) -> Option<&'static str> {
        const LETTERS: [&str; 26] = [
            "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X",
            "Y", "Z",
        ];
        const DIGITS: [&str; 10] = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];
        let typed = event.charactersByApplyingModifiers(NSEventModifierFlags::empty())?.to_string();
        let mut chars = typed.chars();
        let (Some(c), None) = (chars.next(), chars.next()) else {
            return None;
        };
        Some(match c.to_ascii_uppercase() {
            c @ 'A'..='Z' => LETTERS[c as usize - 'A' as usize],
            c @ '0'..='9' => DIGITS[c as usize - '0' as usize],
            ',' => ",",
            '.' => ".",
            '/' => "/",
            '\\' => "\\",
            ';' => ";",
            '\'' => "'",
            '[' => "[",
            ']' => "]",
            '-' => "-",
            '=' => "=",
            '`' => "`",
            _ => return None,
        })
    }

    /// The press, if it's shortcut-like: with Cmd, Control or Option, or a
    /// function key.
    fn press_of(event: &NSEvent) -> Option<KeyPress> {
        let flags = event.modifierFlags();
        let held = |flag| flags.contains(flag);
        let (command, control, option) =
            (held(NSEventModifierFlags::Command), held(NSEventModifierFlags::Control), held(NSEventModifierFlags::Option));
        let code = event.keyCode();
        let key = match function_key(code) {
            Some(key) => key,
            None if command || control || option => named_key(code).or_else(|| character_key(event))?,
            None => return None,
        };
        Some(KeyPress {
            key,
            mod_key: command,
            ctrl: control,
            alt: option,
            shift: held(NSEventModifierFlags::Shift),
            repeat: event.isARepeat(),
        })
    }

    /// Whether the tab's page has the keyboard in `event`'s window.
    fn has_keyboard(wk: &WKWebView, event: &NSEvent) -> bool {
        let mtm = MainThreadMarker::from(wk);
        let Some(responder) = event.window(mtm).and_then(|window| window.firstResponder()) else {
            return false;
        };
        responder.downcast::<NSView>().is_ok_and(|view| view.isDescendantOf(wk))
    }

    /// Hears every key pressed in the app, before the window does: a page's
    /// keys never reach the app's own webview.
    fn install_monitor() {
        if MONITOR.replace(true) {
            return;
        }
        let handler = RcBlock::new(|event: NonNull<NSEvent>| -> *mut NSEvent {
            // SAFETY: AppKit hands the handler a live event.
            let target = unsafe { event.as_ref() };
            let taken = WATCHING.with_borrow_mut(|watching| {
                watching.retain(|(wk, _)| wk.load().is_some());
                let Some((_, on_key)) = watching.iter().find(|(wk, _)| wk.load().is_some_and(|wk| has_keyboard(&wk, target))) else {
                    return false;
                };
                press_of(target).is_some_and(on_key)
            });
            if taken { ptr::null_mut() } else { event.as_ptr() }
        });
        // SAFETY: the handler returns the event or nil, as asked. The
        // monitor lasts as long as the app, so its token isn't kept.
        let monitor = unsafe { NSEvent::addLocalMonitorForEventsMatchingMask_handler(NSEventMask::KeyDown, &handler) };
        std::mem::forget(monitor);
    }

    /// Calls `on_key` for each shortcut-like key pressed while the tab's page
    /// has the keyboard (with Cmd, Control or Option, or a function key),
    /// before the page sees it; true keeps it from the page.
    pub fn watch_keys(webview: &Webview, on_key: impl Fn(KeyPress) -> bool + Send + 'static) {
        let _ = with_wk(webview, move |wk| {
            install_monitor();
            WATCHING.with_borrow_mut(|watching| watching.push((Weak::from(wk), Box::new(on_key))));
        });
    }

    pub fn back(webview: &Webview) {
        let _ = with_wk(webview, |wk| unsafe {
            wk.goBack();
        });
    }

    pub fn forward(webview: &Webview) {
        let _ = with_wk(webview, |wk| unsafe {
            wk.goForward();
        });
    }

    pub fn stop(webview: &Webview) {
        let _ = with_wk(webview, |wk| unsafe { wk.stopLoading() });
    }

    pub fn devtools(webview: &Webview) {
        let _ = with_wk(webview, |wk| unsafe {
            // WebKit's own, private but long-lived: what Safari's Develop menu
            // and wry's `open_devtools` call.
            let inspector = sel!(_inspector);
            if !wk.respondsToSelector(inspector) {
                return;
            }
            let inspector: *mut AnyObject = msg_send![wk, _inspector];
            if let Some(inspector) = inspector.as_ref() {
                let show: Sel = sel!(show);
                if inspector.class().responds_to(show) {
                    let () = msg_send![inspector, show];
                }
            }
        });
    }

    /// What a screenshot needs to know of the page, in CSS pixels.
    #[derive(Default)]
    struct Metrics {
        scroll_x: f64,
        scroll_y: f64,
        width: f64,
    }

    const METRICS: &str = "JSON.stringify([scrollX, scrollY, \
        Math.max(document.documentElement.scrollWidth, document.body ? document.body.scrollWidth : 0)])";

    async fn metrics(webview: &Webview) -> Result<Metrics, String> {
        let (tx, rx) = oneshot::channel::<String>();
        let tx = std::sync::Mutex::new(Some(tx));
        webview
            .eval_with_callback(METRICS, move |out| {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(out);
                }
            })
            .map_err(err)?;
        let out = tokio::time::timeout(Duration::from_secs(5), rx)
            .await
            .map_err(|_| "The page didn't answer in time.".to_owned())?
            .map_err(|_| "The tab closed.".to_owned())?;
        // The callback gets the result as JSON: here, a JSON string of JSON.
        let inner: String = serde_json::from_str(&out).map_err(err)?;
        let v: Vec<f64> = serde_json::from_str::<Value>(&inner)
            .map_err(err)?
            .as_array()
            .map(|a| a.iter().map(|n| n.as_f64().unwrap_or(0.0)).collect())
            .unwrap_or_default();
        let at = |i: usize| v.get(i).copied().unwrap_or(0.0);
        Ok(Metrics { scroll_x: at(0), scroll_y: at(1), width: at(2) })
    }


    /// Draws a PDF of the page at `ratio` pixels to its points, its top
    /// `max_css_height` CSS pixels at most (`css_width` across).
    fn rasterize(pdf: &NSData, ratio: f64, css_width: f64, max_css_height: f64, jpeg: bool) -> Option<Vec<u8>> {
        let rep = NSPDFImageRep::imageRepWithData(pdf)?;
        let bounds = rep.bounds();
        if bounds.size.width < 1.0 || bounds.size.height < 1.0 {
            return None;
        }
        // The PDF is in the view's points: CSS pixels times the page zoom.
        let zoom = if css_width >= 1.0 { bounds.size.width / css_width } else { 1.0 };
        let (w, full_h) = ((bounds.size.width * ratio).round(), (bounds.size.height * ratio).round());
        let h = full_h.min((max_css_height * zoom * ratio).round());
        let bitmap = unsafe {
            NSBitmapImageRep::initWithBitmapDataPlanes_pixelsWide_pixelsHigh_bitsPerSample_samplesPerPixel_hasAlpha_isPlanar_colorSpaceName_bytesPerRow_bitsPerPixel(
                NSBitmapImageRep::alloc(),
                ptr::null_mut(),
                w as isize,
                h as isize,
                8,
                4,
                true,
                false,
                NSDeviceRGBColorSpace,
                0,
                0,
            )
        }?;
        let context = NSGraphicsContext::graphicsContextWithBitmapImageRep(&bitmap)?;
        NSGraphicsContext::saveGraphicsState_class();
        NSGraphicsContext::setCurrentContext(Some(&context));
        NSColor::whiteColor().setFill();
        NSRectFill(CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(w, h)));
        // PDF and bitmap both count up from the bottom: shift the page down
        // so its top lands in the picture.
        rep.drawInRect(CGRect::new(CGPoint::new(0.0, h - full_h), CGSize::new(w, full_h)));
        context.flushGraphics();
        NSGraphicsContext::restoreGraphicsState_class();
        encode_bitmap(&bitmap, jpeg)
    }

    /// A bitmap's bytes as PNG or JPEG.
    fn encode_bitmap(bitmap: &NSBitmapImageRep, jpeg: bool) -> Option<Vec<u8>> {
        let data = unsafe {
            if jpeg {
                let key: &NSBitmapImageRepPropertyKey = NSImageCompressionFactor;
                let quality = NSNumber::new_f64(0.82);
                let props = NSDictionary::from_slices(&[key], &[&*quality as &AnyObject]);
                bitmap.representationUsingType_properties(NSBitmapImageFileType::JPEG, &props)
            } else {
                bitmap.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
            }
        }?;
        Some(data.to_vec())
    }

    /// An image's bytes as PNG or JPEG.
    fn encode(image: &NSImage, jpeg: bool) -> Option<Vec<u8>> {
        let tiff = image.TIFFRepresentation()?;
        encode_bitmap(&*NSBitmapImageRep::imageRepWithData(&tiff)?, jpeg)
    }

    /// The whole page as a PDF: WebKit's snapshots only paint what's
    /// scrolled into view, but a PDF of the page has all of it.
    async fn page_pdf(webview: &Webview) -> Result<Retained<NSData>, String> {
        let (tx, rx) = oneshot::channel::<Result<SendData, String>>();
        with_wk(webview, move |wk| unsafe {
            let mtm = MainThreadMarker::from(wk);
            let tx = Cell::new(Some(tx));
            let done = RcBlock::new(move |data: *mut NSData, error: *mut NSError| {
                let Some(tx) = tx.take() else {
                    return;
                };
                let result = match (Retained::retain(data), error.as_ref()) {
                    (Some(data), _) => Ok(SendData(data)),
                    (None, Some(error)) => Err(error.localizedDescription().to_string()),
                    (None, None) => Err("The page gave no picture.".to_owned()),
                };
                let _ = tx.send(result);
            });
            wk.createPDFWithConfiguration_completionHandler(Some(&WKPDFConfiguration::new(mtm)), &done);
        })?;
        let data = tokio::time::timeout(Duration::from_secs(20), rx)
            .await
            .map_err(|_| "The page didn't answer in time.".to_owned())?
            .map_err(|_| "The tab closed.".to_owned())??;
        Ok(data.0)
    }

    /// PDF bytes on their way off the main thread. NSData is immutable,
    /// so any thread may read it.
    struct SendData(Retained<NSData>);
    // SAFETY: an NSData (not NSMutableData: WebKit hands over a fresh,
    // finished one) is safe to share across threads.
    unsafe impl Send for SendData {}

    /// The tab's picture: PNG or JPEG bytes. It must be shown (or parked off
    /// screen): a hidden webview paints nothing.
    pub async fn screenshot(webview: &Webview, shot: Shot) -> Result<Vec<u8>, String> {
        let clip = shot.clip.filter(|c| c.width >= 1.0 && c.height >= 1.0);
        if shot.full_page && clip.is_none() {
            let width = metrics(webview).await?.width;
            let pdf = SendData(page_pdf(webview).await?);
            // A pixel to each of the view's points, not the screen's
            // backing pixels: a long page is big enough at that.
            let ratio = shot.scale.unwrap_or(1.0);
            return tokio::task::spawn_blocking(move || {
                let pdf = pdf;
                rasterize(&pdf.0, ratio, width, MAX_PAGE_HEIGHT, shot.jpeg)
            })
            .await
            .map_err(err)?
            .ok_or_else(|| "The picture couldn't be drawn.".to_owned());
        }
        // A clip is from the document's corner; WebKit wants it from the view's.
        let scroll = match clip {
            Some(_) => {
                let m = metrics(webview).await?;
                (m.scroll_x, m.scroll_y)
            }
            None => (0.0, 0.0),
        };

        let (tx, rx) = oneshot::channel::<Result<Vec<u8>, String>>();
        let jpeg = shot.jpeg;
        with_wk(webview, move |wk| unsafe {
            let config = WKSnapshotConfiguration::new(MainThreadMarker::from(wk));
            if let Some(clip) = clip {
                let zoom = wk.pageZoom();
                config.setRect(CGRect::new(
                    CGPoint::new((clip.x - scroll.0) * zoom, (clip.y - scroll.1) * zoom),
                    CGSize::new(clip.width * zoom, clip.height * zoom),
                ));
                // In points, each the screen's backing pixels: `scale` undoes
                // the zoom of a page fitted to its panel, as on Windows.
                config.setSnapshotWidth(Some(&NSNumber::new_f64(clip.width * zoom * shot.scale.unwrap_or(1.0))));
            }
            let tx = Cell::new(Some(tx));
            let done = RcBlock::new(move |image: *mut NSImage, error: *mut NSError| {
                let Some(tx) = tx.take() else {
                    return;
                };
                let result = match (image.as_ref(), error.as_ref()) {
                    (Some(image), _) => encode(image, jpeg).ok_or_else(|| "The picture couldn't be encoded.".to_owned()),
                    (None, Some(error)) => Err(error.localizedDescription().to_string()),
                    (None, None) => Err("The page gave no picture.".to_owned()),
                };
                let _ = tx.send(result);
            });
            wk.takeSnapshotWithConfiguration_completionHandler(Some(&config), &done);
        })?;
        tokio::time::timeout(Duration::from_secs(20), rx)
            .await
            .map_err(|_| "The page didn't answer in time.".to_owned())?
            .map_err(|_| "The tab closed.".to_owned())?
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    use super::*;

    pub fn attach(_webview: &Webview, _on_history: impl Fn(String, bool, bool) + Send + 'static) {}

    pub fn watch_keys(_webview: &Webview, _on_key: impl Fn(KeyPress) -> bool + Send + 'static) {}

    pub fn back(webview: &Webview) {
        let _ = webview.eval("history.back()");
    }

    pub fn forward(webview: &Webview) {
        let _ = webview.eval("history.forward()");
    }

    pub fn stop(webview: &Webview) {
        let _ = webview.eval("window.stop()");
    }

    pub fn devtools(webview: &Webview) {
        #[cfg(debug_assertions)]
        webview.open_devtools();
        #[cfg(not(debug_assertions))]
        let _ = webview;
    }

    pub async fn screenshot(_webview: &Webview, _shot: Shot) -> Result<Vec<u8>, String> {
        Err("Screenshots of browser tabs aren't supported on this platform yet.".into())
    }
}
