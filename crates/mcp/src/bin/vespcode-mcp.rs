//! The bridge on its own, for tests: what `vespcode mcp` runs in the app.

fn main() {
    if let Err(e) = vespcode_mcp::run_from_env() {
        eprintln!("vespcode-mcp: {e}");
        std::process::exit(1);
    }
}
