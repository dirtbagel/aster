//! The phone link's guard rails on Windows: the firewall rule, finding Aster
//! Link when it shouldn't be running, and the network type.
//!
//! - The firewall rule lets phones reach Aster Link: inbound TCP on its ports,
//!   for that one program, on private networks and the local subnet only. Adding
//!   or removing it needs administrator rights, so Windows asks (UAC).
//! - The watchdog (link.rs) asks here every few seconds whether Aster Link is
//!   running, its port is open or its rule is present while the switch is off.
//! - Public networks (a café, a hotel) switch the link off.

use std::os::windows::process::CommandExt;
use std::path::Path;
use std::process::Command;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use windows::core::{PCWSTR, PWSTR};
use windows::Win32::Foundation::{CloseHandle, ERROR_SUCCESS};
use windows::Win32::NetworkManagement::IpHelper::{
    GetExtendedTcpTable, MIB_TCPTABLE_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
};
use windows::Win32::Networking::NetworkListManager::{
    INetwork, INetworkListManager, NetworkListManager, NLM_CONNECTIVITY_IPV4_INTERNET,
    NLM_CONNECTIVITY_IPV6_INTERNET, NLM_ENUM_NETWORK_CONNECTED, NLM_NETWORK_CATEGORY_PUBLIC,
};
use windows::Win32::Networking::WinSock::AF_INET;
use windows::Win32::System::Com::{
    CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED,
};
use windows::Win32::System::Diagnostics::ToolHelp::{
    CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
};
use windows::Win32::System::Registry::{
    RegCloseKey, RegNotifyChangeKeyValue, RegOpenKeyExW, HKEY, HKEY_LOCAL_MACHINE, KEY_NOTIFY,
    REG_NOTIFY_CHANGE_LAST_SET, REG_NOTIFY_CHANGE_NAME,
};
use windows::Win32::System::Threading::{
    GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, TerminateProcess,
    WaitForSingleObject, INFINITE, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION,
    PROCESS_TERMINATE,
};
use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};
use windows::Win32::UI::WindowsAndMessaging::SW_HIDE;

/// Aster Link's ports; the firewall rule opens these only.
pub const FIRST_PORT: u16 = 39230;
pub const LAST_PORT: u16 = 39239;
pub const EXE_NAME: &str = "aster-link.exe";
const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const FIREWALL_RULES: &str =
    r"SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules";

/// netsh's last answer about the rule, when the registry can't be read.
static NETSH_SAID: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

fn netsh() -> String {
    let root = std::env::var("SystemRoot").unwrap_or_else(|_| r"C:\Windows".into());
    format!(r"{root}\System32\netsh.exe")
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Runs netsh as administrator (Windows asks first) and waits. Ok(exit code).
fn netsh_elevated(args: &str) -> Result<u32, String> {
    *NETSH_SAID.lock().unwrap_or_else(|e| e.into_inner()) = None;
    let (verb, file, params) = (wide("runas"), wide(&netsh()), wide(args));
    let mut info = SHELLEXECUTEINFOW {
        cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
        fMask: SEE_MASK_NOCLOSEPROCESS,
        lpVerb: PCWSTR(verb.as_ptr()),
        lpFile: PCWSTR(file.as_ptr()),
        lpParameters: PCWSTR(params.as_ptr()),
        nShow: SW_HIDE.0,
        ..Default::default()
    };
    unsafe {
        ShellExecuteExW(&mut info)
            .map_err(|_| "Windows didn't allow the change (or you said no).".to_string())?;
        if info.hProcess.is_invalid() {
            return Ok(0);
        }
        WaitForSingleObject(info.hProcess, INFINITE);
        let mut code = 0u32;
        let _ = GetExitCodeProcess(info.hProcess, &mut code);
        let _ = CloseHandle(info.hProcess);
        Ok(code)
    }
}

/// Adds the rule for `exe`: inbound TCP on Aster Link's ports, private networks, local subnet.
pub fn add_rule(name: &str, exe: &Path) -> Result<(), String> {
    let args = format!(
        "advfirewall firewall add rule name=\"{name}\" dir=in action=allow enable=yes \
         program=\"{}\" profile=private protocol=TCP localport={FIRST_PORT}-{LAST_PORT} \
         remoteip=localsubnet description=\"Aster's phone link. Remove it in Aster's Settings › Shortcuts and devices › Phone link.\"",
        exe.display()
    );
    match netsh_elevated(&args)? {
        0 => Ok(()),
        _ => Err("Windows Firewall didn't take the rule.".into()),
    }
}

/// Removes every rule found by [`rule_present`]: by name, or by program if it
/// was made under another name.
pub fn remove_rule(name: &str, exe: &Path) -> Result<(), String> {
    let (by_name, by_exe) = rule_present(name, exe);
    if by_name {
        netsh_elevated(&format!("advfirewall firewall delete rule name=\"{name}\""))?;
    }
    if by_exe {
        netsh_elevated(&format!(
            "advfirewall firewall delete rule name=all program=\"{}\"",
            exe.display()
        ))?;
    }
    match rule_present(name, exe) {
        (false, false) => Ok(()),
        _ => Err("The firewall rule is still there.".into()),
    }
}

/// Is there a firewall rule (name match, other-program match)? Read from the
/// firewall's own list in the registry, which needs no administrator rights;
/// if Windows won't show it, netsh is asked instead (by name only).
pub fn rule_present(name: &str, exe: &Path) -> (bool, bool) {
    let key = winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey(FIREWALL_RULES);
    let Ok(key) = key else {
        // netsh is a whole program to start, so its answer is kept for half a minute
        // (or until Aster changes the rule itself).
        let mut cached = NETSH_SAID.lock().unwrap_or_else(|e| e.into_inner());
        if let Some((at, said)) = *cached {
            if at.elapsed() < Duration::from_secs(30) {
                return (said, false);
            }
        }
        let shown = Command::new(netsh())
            .args([
                "advfirewall",
                "firewall",
                "show",
                "rule",
                &format!("name={name}"),
            ])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .is_ok_and(|o| o.status.success());
        *cached = Some((Instant::now(), shown));
        return (shown, false);
    };
    let exe = exe.to_string_lossy().to_lowercase();
    let (mut by_name, mut by_exe) = (false, false);
    for (_, value) in key.enum_values().flatten() {
        let text = value.to_string();
        for part in text.split('|') {
            match part.split_once('=') {
                Some(("Name", n)) if n == name => by_name = true,
                Some(("App", a)) if a.to_lowercase() == exe => by_exe = true,
                _ => {}
            }
        }
    }
    // A rule with our name for our program counts once, by name.
    (by_name, by_exe && !by_name)
}

/// Calls `changed` whenever Windows Firewall's list of rules changes, waiting without
/// using the processor in between. Returns when Windows won't say (any more).
pub fn watch_rules(changed: impl Fn()) {
    let path = wide(FIREWALL_RULES);
    unsafe {
        let mut key = HKEY::default();
        let r = RegOpenKeyExW(
            HKEY_LOCAL_MACHINE,
            PCWSTR(path.as_ptr()),
            None,
            KEY_NOTIFY,
            &mut key,
        );
        if r != ERROR_SUCCESS {
            return;
        }
        while RegNotifyChangeKeyValue(
            key,
            false,
            REG_NOTIFY_CHANGE_NAME | REG_NOTIFY_CHANGE_LAST_SET,
            None,
            false,
        ) == ERROR_SUCCESS
        {
            changed();
            // A program adding many rules is one change.
            std::thread::sleep(Duration::from_millis(500));
            // One more look, for a change made while nothing was listening.
            changed();
        }
        let _ = RegCloseKey(key);
    }
}

/// Running programs called aster-link.exe: (process id, path if Windows says).
pub fn link_processes() -> Vec<(u32, String)> {
    let mut out = Vec::new();
    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return out;
        };
        let mut e = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut ok = Process32FirstW(snap, &mut e).is_ok();
        while ok {
            let len = e
                .szExeFile
                .iter()
                .position(|&c| c == 0)
                .unwrap_or(e.szExeFile.len());
            let name = String::from_utf16_lossy(&e.szExeFile[..len]);
            if name.eq_ignore_ascii_case(EXE_NAME) {
                out.push((e.th32ProcessID, image_path(e.th32ProcessID).unwrap_or(name)));
            }
            ok = Process32NextW(snap, &mut e).is_ok();
        }
        let _ = CloseHandle(snap);
    }
    out
}

fn image_path(pid: u32) -> Option<String> {
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let mut buf = [0u16; 1024];
        let mut len = buf.len() as u32;
        let r =
            QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len);
        let _ = CloseHandle(h);
        r.ok()?;
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }
}

/// Stops a process. False if Windows wouldn't (one started as administrator).
pub fn kill(pid: u32) -> bool {
    unsafe {
        let Ok(h) = OpenProcess(PROCESS_TERMINATE, false, pid) else {
            return false;
        };
        let ok = TerminateProcess(h, 1).is_ok();
        let _ = CloseHandle(h);
        ok
    }
}

/// Ports in Aster Link's range that a process in `pids` is listening on.
pub fn listening_ports(pids: &[u32]) -> Vec<u16> {
    let mut out = Vec::new();
    if pids.is_empty() {
        return out;
    }
    unsafe {
        let mut size = 0u32;
        let _ = GetExtendedTcpTable(
            None,
            &mut size,
            false,
            AF_INET.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if size == 0 {
            return out;
        }
        // u32s keep the table's alignment.
        let mut buf = vec![0u32; size as usize / 4 + 1];
        let r = GetExtendedTcpTable(
            Some(buf.as_mut_ptr().cast()),
            &mut size,
            false,
            AF_INET.0 as u32,
            TCP_TABLE_OWNER_PID_LISTENER,
            0,
        );
        if r != 0 {
            return out;
        }
        let table = &*(buf.as_ptr() as *const MIB_TCPTABLE_OWNER_PID);
        let rows = std::slice::from_raw_parts(table.table.as_ptr(), table.dwNumEntries as usize);
        for row in rows {
            let port = u16::from_be((row.dwLocalPort & 0xffff) as u16);
            if (FIRST_PORT..=LAST_PORT).contains(&port)
                && pids.contains(&row.dwOwningPid)
                && !out.contains(&port)
            {
                out.push(port);
            }
        }
    }
    out
}

/// Is the PC's internet connection on a network Windows calls Public? Networks
/// without internet (virtual adapters, a cable to a console) don't count.
pub fn on_public_network() -> bool {
    unsafe {
        let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        let Ok(nlm) =
            CoCreateInstance::<_, INetworkListManager>(&NetworkListManager, None, CLSCTX_ALL)
        else {
            return false;
        };
        let Ok(list) = nlm.GetNetworks(NLM_ENUM_NETWORK_CONNECTED) else {
            return false;
        };
        loop {
            let mut one: [Option<INetwork>; 1] = [None];
            let mut got = 0u32;
            if list.Next(&mut one, Some(&mut got)).is_err() || got == 0 {
                return false;
            }
            let Some(net) = one[0].take() else {
                return false;
            };
            let internet = net.GetConnectivity().is_ok_and(|c| {
                c.0 & (NLM_CONNECTIVITY_IPV4_INTERNET.0 | NLM_CONNECTIVITY_IPV6_INTERNET.0) != 0
            });
            if internet
                && net
                    .GetCategory()
                    .is_ok_and(|c| c == NLM_NETWORK_CATEGORY_PUBLIC)
            {
                return true;
            }
        }
    }
}
