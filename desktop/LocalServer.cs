using System;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Threading.Tasks;

// Start only the server shipped with this app. Leave the web and sharing servers alone.
internal sealed class LocalServer : IDisposable
{
    private Process child;
    private readonly string instance = Guid.NewGuid().ToString("N");
    public readonly string DataFolder;
    public Uri Home { get; private set; }

    public LocalServer(string profile)
    {
        // A source checkout gets a marker after packaging. Distributed copies start with fresh storage.
        var root = AppDomain.CurrentDomain.BaseDirectory;
        var project = Path.GetFullPath(Path.Combine(root, "..", ".."));
        bool checkout = File.Exists(Path.Combine(root, "use-project-data")) &&
            File.Exists(Path.Combine(project, "desktop", "build.mjs"));
        DataFolder = Path.GetFullPath(Environment.GetEnvironmentVariable("DATA_DIR") ??
            Path.Combine(checkout ? project : profile, "data"));
    }

    private static int GetPort()
    {
        // A stable origin keeps per-work preferences across launches.
        var socket = new TcpListener(IPAddress.Loopback, 43187);
        try {
            socket.Start();
        } catch (SocketException) {
            socket.Stop();
            socket = new TcpListener(IPAddress.Loopback, 0);
            socket.Start();
        }
        int port = ((IPEndPoint)socket.LocalEndpoint).Port;
        socket.Stop();
        return port;
    }

    public async Task Start()
    {
        int port = GetPort();
        Home = new Uri("http://127.0.0.1:" + port + "/");
        Directory.CreateDirectory(DataFolder);
        string runtime = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "runtime");
        var start = new ProcessStartInfo(Path.Combine(runtime, "node.exe"), "host.mjs") {
            WorkingDirectory = runtime, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardInput = true
        };
        start.EnvironmentVariables["PORT"] = port.ToString();
        start.EnvironmentVariables["HOSTNAME"] = "127.0.0.1";
        start.EnvironmentVariables["DATA_DIR"] = DataFolder;
        start.EnvironmentVariables["FR_DESKTOP_INSTANCE"] = instance;
        start.EnvironmentVariables["NEXT_TELEMETRY_DISABLED"] = "1";
        start.EnvironmentVariables["COOKIE_SECURE"] = "0";
        child = Process.Start(start);
        var timer = Stopwatch.StartNew();
        while (timer.Elapsed.TotalSeconds < 35) {
            if (child == null || child.HasExited) throw new Exception("내 PC 서버가 종료됐습니다. 앱 폴더의 runtime 파일을 확인해 주세요.");
            var request = WebRequest.CreateHttp(new Uri(Home, "api/desktop"));
            request.Proxy = null;
            request.AllowAutoRedirect = false;
            try {
                using (var response = await request.GetResponseAsync())
                using (var reader = new StreamReader(response.GetResponseStream())) {
                    if (await reader.ReadToEndAsync() == instance) return;
                }
            } catch (WebException e) {
                if (e.Response != null) e.Response.Close();
            }
            await Task.Delay(150);
        }
        throw new TimeoutException("내 PC 서버를 시작하지 못했습니다. 앱을 다시 실행해 주세요.");
    }

    public void Dispose()
    {
        if (child == null) return;
        try {
            child.StandardInput.Close();
            if (!child.WaitForExit(6000)) child.Kill();
        } catch (InvalidOperationException) {
            // The server already exited.
        } finally {
            child.Dispose();
            child = null;
        }
    }
}
