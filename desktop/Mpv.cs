using System;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

// Each video has its own decoder and native child window. No managed frame copies.
internal sealed class Mpv : IDisposable
{
    const string Dll = "libmpv-2.dll";
    [DllImport(Dll)] static extern IntPtr mpv_create();
    [DllImport(Dll)] static extern int mpv_initialize(IntPtr h);
    [DllImport(Dll)] static extern int mpv_set_option_string(IntPtr h, string key, string value);
    [DllImport(Dll)] static extern int mpv_set_property_string(IntPtr h, string key, string value);
    [DllImport(Dll)] static extern int mpv_get_property(IntPtr h, string key, int format, out double value);
    [DllImport(Dll)] static extern IntPtr mpv_get_property_string(IntPtr h, string key);
    [DllImport(Dll)] static extern void mpv_free(IntPtr ptr);
    [DllImport(Dll)] static extern int mpv_command_async(IntPtr h, ulong id, IntPtr[] args);
    [DllImport(Dll)] static extern IntPtr mpv_wait_event(IntPtr h, double timeout);
    [DllImport(Dll)] static extern void mpv_terminate_destroy(IntPtr h);
    IntPtr handle;
    public bool Ready { get; private set; }
    public bool Failed { get; private set; }

    public Mpv(IntPtr window)
    {
        handle = mpv_create();
        if (handle == IntPtr.Zero) throw new Exception("재생 엔진을 만들 수 없습니다.");
        try {
            Option("wid", window.ToInt64().ToString(CultureInfo.InvariantCulture));
            Option("config", "no");
            Option("load-scripts", "no");
            Option("ytdl", "no");
            Option("access-references", "no");
            Option("sub-auto", "no");
            Option("audio-file-auto", "no");
            Option("input-default-bindings", "no");
            Option("input-vo-keyboard", "no");
            Option("osc", "no");
            Option("osd-level", "0");
            Option("hwdec", "auto-safe");
            Option("keep-open", "yes");
            Option("pause", "yes");
            Option("image-display-duration", "inf");
            if (mpv_initialize(handle) < 0) throw new Exception("재생 엔진을 시작할 수 없습니다.");
        } catch { Dispose(); throw; }
    }

    void Option(string key, string value)
    {
        if (mpv_set_option_string(handle, key, value) < 0) throw new Exception("재생 옵션 오류  " + key);
    }

    public static string Number(double value) { return value.ToString("0.########", CultureInfo.InvariantCulture); }
    public void Set(string key, string value) { mpv_set_property_string(handle, key, value); }
    public double Read(string key, double fallback = 0)
    {
        double value;
        return mpv_get_property(handle, key, 5, out value) >= 0 && !double.IsNaN(value) && !double.IsInfinity(value) ? value : fallback;
    }
    public string Text(string key)
    {
        IntPtr value = mpv_get_property_string(handle, key);
        if (value == IntPtr.Zero) return "";
        try { return Marshal.PtrToStringAnsi(value); } finally { mpv_free(value); }
    }

    // Pass argv, never a command string. Paths can contain quotes, spaces and Korean.
    public void Command(params string[] args)
    {
        var argv = new IntPtr[args.Length + 1];
        try {
            for (int i = 0; i < args.Length; i++) {
                byte[] bytes = Encoding.UTF8.GetBytes(args[i] + "\0");
                argv[i] = Marshal.AllocHGlobal(bytes.Length);
                Marshal.Copy(bytes, 0, argv[i], bytes.Length);
            }
            if (mpv_command_async(handle, 0, argv) < 0) Failed = true;
        } finally {
            foreach (IntPtr p in argv) if (p != IntPtr.Zero) Marshal.FreeHGlobal(p);
        }
    }
    public void Load(string file)
    {
        if (!File.Exists(file)) throw new FileNotFoundException("영상 파일이 없습니다.");
        Set("pause", "yes");
        Ready = Failed = false;
        Command("loadfile", Path.GetFullPath(file), "replace");
    }
    public void Poll()
    {
        for (;;) {
            IntPtr e = mpv_wait_event(handle, 0);
            int id = Marshal.ReadInt32(e);
            if (id == 0) return;
            if (id == 8) Ready = true; // MPV_EVENT_FILE_LOADED
            if (id == 7 && Marshal.ReadInt32(Marshal.ReadIntPtr(e, 16)) == 4) Failed = true; // END_FILE_ERROR
        }
    }
    public void Dispose()
    {
        if (handle == IntPtr.Zero) return;
        mpv_terminate_destroy(handle);
        handle = IntPtr.Zero;
    }
}
