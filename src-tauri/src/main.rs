// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "linux")]
fn configure_linux_graphics_env() {
    use std::env;
    use std::fs;
    use std::path::Path;

    // Allow explicit user override to force hardware rendering
    if env::var_os("AEGIS_FORCE_HARDWARE_RENDERING").is_some() {
        return;
    }

    // WebKitGTK 2.42+ on Linux frequently renders blank surfaces with DMA-BUF enabled;
    // disabling DMA-BUF alone keeps hardware GL compositing intact on supported GPUs.
    if env::var_os("WEBKIT_DISABLE_DMABUF_RENDERER").is_none() {
        env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");
    }

    let force_software = env::var_os("AEGIS_SOFTWARE_RENDERING").is_some();

    // Detect virtualized / software-only graphics environments (e.g. VMware without 3D, VirtualBox, QEMU)
    let dmi_paths = [
        "/sys/class/dmi/id/sys_vendor",
        "/sys/class/dmi/id/product_name",
        "/sys/class/dmi/id/board_vendor",
    ];
    let is_vm_vendor = dmi_paths.iter().any(|path| {
        fs::read_to_string(path)
            .map(|content| {
                let lower = content.to_ascii_lowercase();
                lower.contains("vmware")
                    || lower.contains("virtualbox")
                    || lower.contains("qemu")
                    || lower.contains("kvm")
                    || lower.contains("bochs")
                    || lower.contains("parallels")
            })
            .unwrap_or(false)
    });

    // Check whether a hardware DRI render node (/dev/dri/renderD*) is present
    let has_render_node = Path::new("/dev/dri")
        .read_dir()
        .ok()
        .map(|entries| {
            entries.flatten().any(|entry| {
                entry
                    .file_name()
                    .to_str()
                    .map(|name| name.starts_with("renderD"))
                    .unwrap_or(false)
            })
        })
        .unwrap_or(false);

    if force_software || is_vm_vendor || !has_render_node {
        // On VMware without 3D acceleration, both compositing mode disablement and software GL
        // are required together so WebKitGTK paints cleanly instead of showing a blank window.
        if env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
            env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
        }
        if env::var_os("LIBGL_ALWAYS_SOFTWARE").is_none() {
            env::set_var("LIBGL_ALWAYS_SOFTWARE", "1");
        }
    }
}

fn main() {
    #[cfg(target_os = "linux")]
    configure_linux_graphics_env();

    file_encryption_tool_lib::run();
}
