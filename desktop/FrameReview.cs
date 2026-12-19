using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class FrameReview : Form
{
    static readonly Color Surface = Color.FromArgb(17, 19, 24);
    static readonly Color ButtonColor = Color.FromArgb(35, 39, 50);
    static readonly Color Accent = Color.FromArgb(86, 107, 211);
    static readonly string Profile = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "FrameReview");
    readonly WebView2 view = new WebView2();
    readonly Label status = new Label();
    readonly LocalServer server;
    readonly Button back, forward, reload, openPlayer;
    readonly FlowLayoutPanel bar;
    readonly ReviewPlayer player;
    bool started, closing, stopped;
    Uri home;

    [STAThread]
    static void Main(string[] args)
    {
        bool first;
        using (var mutex = new Mutex(true, @"Local\FrameReview.Desktop", out first)) {
            if (!first) {
                MessageBox.Show("프레임 리뷰가 이미 실행 중입니다. 작업 표시줄에서 열어 주세요.", "프레임 리뷰");
                return;
            }
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var app = new FrameReview(null)) {
                if (args.Length > 0 && File.Exists(args[0])) app.Shown += delegate { app.player.OpenFile(args[0], false); };
                Application.Run(app);
            }
        }
    }

    internal static Button ActionButton(string text, int width, EventHandler click, bool primary = false)
    {
        var button = new Button {
            Text = text, AutoSize = false, Size = new Size(width, 30), FlatStyle = FlatStyle.Flat,
            BackColor = primary ? Accent : ButtonColor, ForeColor = Color.White, Cursor = Cursors.Hand,
            Margin = new Padding(2, 0, 2, 0), UseVisualStyleBackColor = false
        };
        button.FlatAppearance.BorderSize = 0;
        button.Click += click;
        return button;
    }

    FrameReview(Uri address)
    {
        home = address;
        if (address == null) server = new LocalServer(Profile);
        Text = "프레임 리뷰   ·   " + (address == null ? "내 PC" : address.Authority);
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        BackColor = Surface;
        ForeColor = Color.White;
        Font = new Font("맑은 고딕", 9F);
        AutoScaleMode = AutoScaleMode.Dpi;
        AutoScaleDimensions = new SizeF(96, 96);
        MinimumSize = new Size(540, 600);
        ClientSize = new Size(1440, 900);
        StartPosition = FormStartPosition.CenterScreen;
        WindowState = FormWindowState.Maximized;
        bar = new FlowLayoutPanel {
            Dock = DockStyle.Top, Height = 44, Padding = new Padding(8, 7, 8, 7),
            AutoSize = true, WrapContents = true, BackColor = Surface
        };
        back = ActionButton("←", 36, delegate { view.GoBack(); });
        forward = ActionButton("→", 36, delegate { view.GoForward(); });
        reload = ActionButton("새로고침", 82, delegate { view.Reload(); });
        back.Enabled = forward.Enabled = reload.Enabled = false;
        openPlayer = ActionButton("플레이어로 열기", 138, OpenPlayer, true);
        bar.Controls.AddRange(new Control[] { openPlayer, back, forward, reload });
        if (server != null) {
            bar.Controls.Add(ActionButton("플레이어", 86, delegate { ShowPlayer(); }));
            bar.Controls.Add(ActionButton("내 PC", 74, delegate {
                if (home != null && view.CoreWebView2 != null) view.Source = home;
            }));
            bar.Controls.Add(ActionButton("공유 주소 열기", 124, OpenShare, true));
            bar.Controls.Add(ActionButton("데이터 폴더", 102, delegate {
                if (Directory.Exists(server.DataFolder)) Process.Start("explorer.exe", "\"" + Path.GetFullPath(server.DataFolder) + "\"");
            }));
        } else {
            bar.Controls.Add(ActionButton("내 PC로 돌아가기", 150, delegate { Close(); }, true));
            bar.Controls.Add(new Label { Text = "공유 연결   ·   " + address.Authority, AutoSize = true,
                ForeColor = Color.LightSteelBlue, Margin = new Padding(14, 6, 0, 0) });
        }
        status.Dock = DockStyle.Fill;
        status.TextAlign = ContentAlignment.MiddleCenter;
        status.Font = new Font(Font.FontFamily, 12F);
        status.Text = address == null ? "내 PC의 작업을 불러오는 중…" : "공유 작업에 연결하는 중…";
        view.Dock = DockStyle.Fill;
        view.DefaultBackgroundColor = Surface;
        view.CreationProperties = new CoreWebView2CreationProperties {
            UserDataFolder = Path.Combine(Profile, address == null ? "LocalProfile" : "SharedProfile")
        };
        Controls.Add(status);
        Controls.Add(view);
        Controls.Add(bar);
        player = new ReviewPlayer(ShowProjects, server == null ? null : new EventHandler(OpenShare));
        Controls.Add(player);
        player.BringToFront();
        player.Visible = address == null;
        bar.Visible = view.Visible = status.Visible = address != null;
        if (address != null) Shown += Start;
    }

    void ShowProjects(object sender, EventArgs e)
    {
        player.PauseAll();
        player.Visible = false;
        bar.Visible = view.Visible = true;
        if (!started) { status.Visible = true; Start(sender, e); }
        else if (view.CoreWebView2 != null) view.CoreWebView2.Resume();
    }

    async void ShowPlayer()
    {
        bar.Visible = view.Visible = status.Visible = false;
        player.Visible = true;
        player.Focus();
        var core = view.CoreWebView2;
        if (core == null) return;
        try {
            await core.ExecuteScriptAsync("document.querySelectorAll('video,audio').forEach(v => v.pause())");
            if (!IsDisposed && player.Visible) await core.TrySuspendAsync();
        } catch (InvalidOperationException) { }
    }

    async void OpenPlayer(object sender, EventArgs e)
    {
        if (view.CoreWebView2 == null || !SameOrigin(view.Source)) return;
        ReviewSource source = null;
        openPlayer.Enabled = false;
        openPlayer.Text = "불러오는 중…";
        try {
            var page = view.Source;
            source = await ReviewSource.Open(view.CoreWebView2, page, server == null ? null : server.DataFolder);
            if (IsDisposed || page != view.Source) return;
            await player.OpenWork(source);
            source = null;
            if (!IsDisposed) ShowPlayer();
        } catch (Exception ex) {
            if (!IsDisposed) MessageBox.Show(this, ex.Message, "작업 열기");
        } finally {
            if (source != null) source.Dispose();
            if (!IsDisposed) { openPlayer.Text = "플레이어로 열기"; openPlayer.Enabled = true; }
        }
    }

    protected override bool ProcessCmdKey(ref Message msg, Keys key)
    {
        if (player.Visible && player.Shortcut(key)) return true;
        return base.ProcessCmdKey(ref msg, key);
    }

    async void Start(object sender, EventArgs e)
    {
        started = true;
        try {
            if (server != null) {
                await server.Start();
                home = server.Home;
            }
            if (IsDisposed) return;
            await view.EnsureCoreWebView2Async(null);
            if (IsDisposed) return;
            var core = view.CoreWebView2;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.IsWebMessageEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.HistoryChanged += delegate {
                back.Enabled = core.CanGoBack;
                forward.Enabled = core.CanGoForward;
            };
            core.NavigationStarting += (s, args) => {
                Uri target;
                if (!Uri.TryCreate(args.Uri, UriKind.Absolute, out target) || !SameOrigin(target)) {
                    args.Cancel = true;
                    if (args.IsUserInitiated) External(target);
                }
            };
            core.NewWindowRequested += (s, args) => {
                args.Handled = true;
                Uri target;
                if (!args.IsUserInitiated || !Uri.TryCreate(args.Uri, UriKind.Absolute, out target)) return;
                if (SameOrigin(target)) BeginInvoke(new Action(() => view.Source = target));
                else External(target);
            };
            core.NavigationCompleted += (s, args) => {
                if (args.WebErrorStatus == CoreWebView2WebErrorStatus.OperationCanceled) return;
                status.Visible = !args.IsSuccess;
                if (!args.IsSuccess) status.Text = "연결할 수 없습니다. 주소와 서버 상태를 확인하고 새로고침을 눌러 주세요.";
            };
            reload.Enabled = true;
            view.Source = home;
        } catch (WebView2RuntimeNotFoundException) {
            status.Text = "Microsoft Edge WebView2 Runtime을 설치한 뒤 다시 실행해 주세요.";
        } catch (Exception error) {
            if (!IsDisposed) status.Text = "프레임 리뷰를 열지 못했습니다.\n" + error.Message;
        }
    }

    bool SameOrigin(Uri target)
    {
        return target.Scheme == home.Scheme && target.Authority == home.Authority && target.UserInfo.Length == 0;
    }

    static void External(Uri target)
    {
        if (target == null || (target.Scheme != "https" && target.Scheme != "http")) return;
        Process.Start(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
    }

    void OpenShare(object sender, EventArgs e)
    {
        using (var prompt = new Form {
            Text = "공유 주소 열기", BackColor = Surface, ForeColor = ForeColor, Font = Font, Icon = Icon,
            StartPosition = FormStartPosition.CenterParent, FormBorderStyle = FormBorderStyle.FixedDialog,
            ShowInTaskbar = false, MaximizeBox = false, MinimizeBox = false, ClientSize = new Size(530, 172),
            AutoScaleMode = AutoScaleMode.Dpi, AutoScaleDimensions = new SizeF(96, 96)
        }) {
            var entry = new TextBox { Left = 20, Top = 52, Width = 490, Font = new Font(Font.FontFamily, 11F) };
            var message = new Label { Left = 20, Top = 88, Width = 490, Height = 25, ForeColor = Color.LightSteelBlue,
                Text = "예시   https://review.example.com/s/…" };
            var cancel = ActionButton("취소", 76, delegate { prompt.Close(); });
            cancel.Location = new Point(336, 120);
            var connect = ActionButton("열기", 90, delegate {
                Uri target;
                if (!Uri.TryCreate(entry.Text.Trim(), UriKind.Absolute, out target) ||
                    (target.Scheme != "https" && !(target.Scheme == "http" && target.IsLoopback)) ||
                    target.UserInfo.Length != 0) {
                    message.Text = "HTTPS 주소 또는 이 PC의 localhost 주소를 입력해 주세요.";
                    message.ForeColor = Color.LightSalmon;
                    entry.Focus();
                    return;
                }
                prompt.Close();
                new FrameReview(target).Show(this);
            }, true);
            connect.Location = new Point(420, 120);
            prompt.Controls.AddRange(new Control[] { entry, message, cancel, connect,
                new Label { Text = "받은 프레임 리뷰 주소를 붙여넣으세요.", AutoSize = true, Left = 18, Top = 20 } });
            prompt.AcceptButton = connect;
            prompt.CancelButton = cancel;
            prompt.ShowDialog(this);
        }
    }

    protected override async void OnFormClosing(FormClosingEventArgs e)
    {
        base.OnFormClosing(e);
        if (e.Cancel || stopped || e.CloseReason == CloseReason.FormOwnerClosing) return;
        // libmpv tears down its child windows on a decoder thread. Keep the
        // Windows message loop running while those windows notify their parent.
        e.Cancel = true;
        if (closing) return;
        closing = true;
        Enabled = false;
        await System.Threading.Tasks.Task.Yield();
        foreach (Form window in OwnedForms) {
            var child = window as FrameReview;
            if (child != null && !child.IsDisposed) await child.player.Shutdown();
        }
        await player.Shutdown();
        stopped = true;
        if (!IsDisposed) Close();
    }

    protected override void OnFormClosed(FormClosedEventArgs e)
    {
        player.Dispose();
        view.Dispose();
        if (server != null) server.Dispose();
        base.OnFormClosed(e);
    }
}
