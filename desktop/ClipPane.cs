using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class Scrubber : Control
{
    public int[] Marks = new int[0];
    public int Frame, Last, Start = -1, End = -1;
    public Action<int, bool> Seek;

    public Scrubber()
    {
        DoubleBuffered = true;
        Cursor = Cursors.Hand;
        MouseDown += (s, e) => { if (e.Button == MouseButtons.Left) { Capture = true; MoveTo(e.X, false); } };
        MouseMove += (s, e) => { if (Capture && e.Button == MouseButtons.Left) MoveTo(e.X, false); };
        MouseUp += (s, e) => { if (e.Button == MouseButtons.Left) { Capture = false; MoveTo(e.X, true); } };
    }
    void MoveTo(int x, bool exact)
    {
        double part = Math.Max(0, Math.Min(1, (x - 8.0) / Math.Max(1, Width - 16)));
        Seek((int)Math.Round(part * Last), exact);
    }
    int X(int f) { return 8 + (int)((Width - 16.0) * Math.Min(Last, Math.Max(0, f)) / Math.Max(1, Last)); }
    protected override void OnPaint(PaintEventArgs e)
    {
        int y = Height / 2;
        var g = e.Graphics;
        using (var track = new SolidBrush(Color.FromArgb(57, 64, 79)))
            g.FillRectangle(track, 8, y - 2, Width - 16, 4);
        g.FillRectangle(Brushes.CornflowerBlue, 8, y - 2, X(Frame) - 8, 4);
        if (Start >= 0) g.FillRectangle(Brushes.Turquoise, X(Start), y + 4, End < 0 ? 2 : X(End) - X(Start) + 2, 3);
        foreach (int mark in Marks) g.FillRectangle(Brushes.Orange, X(mark) - 1, y - 8, 3, 7);
        g.FillEllipse(Brushes.White, X(Frame) - 5, y - 5, 10, 10);
    }
}

internal sealed class ClipPane : Panel
{
    readonly Panel screen = new Panel { BackColor = Color.FromArgb(8, 9, 12) };
    readonly Label empty = new Label { TextAlign = ContentAlignment.MiddleCenter, ForeColor = Color.LightSteelBlue, Dock = DockStyle.Fill };
    readonly Label name = new Label { AutoEllipsis = true, TextAlign = ContentAlignment.MiddleLeft, UseMnemonic = false };
    readonly Label time = new Label { ForeColor = Color.LightSteelBlue, TextAlign = ContentAlignment.MiddleRight };
    readonly Scrubber seek = new Scrubber();
    readonly Button play, prev, next, speed, mute, repeat, range;
    readonly bool reference;
    readonly ToolTip tips = new ToolTip();
    readonly double[] speeds = { 1, 1.5, 2, 0.25, 0.5, 0.75 };
    public readonly Panel Header = new Panel();
    public readonly Button Open;
    public readonly Button Solo;
    public event Action<string> FileDropped;
    public event Action<Point> TitleDropped;
    public bool ContainsDrop(Point point) { return screen.RectangleToScreen(screen.ClientRectangle).Contains(point); }
    public event Action<int> FrameChanged;
    Mpv mpv;
    int speedIndex;
    int zoom;
    double fps = 30, initial, start, end;
    bool loaded, paused = true, muted, loop = true, autoplay, project, active, still;
    public int Offset { get; private set; }
    public int Frame { get { return seek.Frame + Offset; } }
    public bool HasMedia { get { return active && mpv != null && !mpv.Failed; } }
    public double Fps { get { return fps; } }
    public string Title { get { return name.Text; } }
    public bool Paused { get { return paused; } }

    public ClipPane(bool isReference)
    {
        reference = muted = isReference;
        BackColor = Color.FromArgb(24, 27, 35);
        name.ForeColor = reference ? Color.Turquoise : Color.FromArgb(175, 193, 255);
        Open = FrameReview.ActionButton(reference ? "＋ 추가" : "영상 열기", 80, null, !reference);
        Solo = FrameReview.ActionButton("단독 보기", 88, null);
        Solo.Visible = reference;
        Solo.Enabled = false;
        Header.Controls.AddRange(new Control[] { name, Open, Solo });
        if (reference) {
            name.Cursor = Cursors.Hand;
            tips.SetToolTip(name, "작업 영상으로 끌어 단독 보기");
            // Capture over the native video child too. It has its own OLE drop target.
            name.MouseDown += (s, e) => {
                if (e.Button != MouseButtons.Left || !HasMedia) return;
                name.Capture = true;
                name.Cursor = Cursors.SizeAll;
            };
            name.MouseUp += (s, e) => {
                name.Capture = false;
                name.Cursor = Cursors.Hand;
                if (e.Button == MouseButtons.Left && HasMedia && TitleDropped != null)
                    TitleDropped(name.PointToScreen(e.Location));
            };
        }
        screen.Controls.Add(empty);
        foreach (Control surface in new Control[] { screen, empty, this }) {
            surface.AllowDrop = true;
            surface.DragEnter += (s, e) => {
                if (e.Data.GetDataPresent(DataFormats.FileDrop))
                    e.Effect = DragDropEffects.Copy;
            };
            surface.DragDrop += (s, e) => {
                if (e.Data.GetDataPresent(DataFormats.FileDrop)) {
                    var paths = (string[])e.Data.GetData(DataFormats.FileDrop);
                    if (paths.Length > 0 && FileDropped != null) FileDropped(paths[0]);
                }
            };
        }
        play = Transport("▶", "재생 · 정지   Space", Toggle);
        prev = Transport("◀", "이전 프레임   ←", () => Step(-1));
        next = Transport("▶", "다음 프레임   →", () => Step(1));
        speed = Transport("1×", "재생 속도", () => {
            speedIndex = (speedIndex + 1) % speeds.Length;
            var value = Mpv.Number(speeds[speedIndex]);
            speed.Text = value + "×";
            if (mpv != null) mpv.Set("speed", value);
        });
        mute = Transport(muted ? "무음" : "소리", "소리 켜기 · 끄기   M", ToggleMute);
        repeat = Transport("반복", "전체 반복 켜기 · 끄기", () => {
            loop = !loop;
            repeat.ForeColor = loop ? Color.Turquoise : Color.Silver;
            if (mpv != null) mpv.Set("loop-file", loop ? "inf" : "no");
        });
        repeat.ForeColor = Color.Turquoise;
        range = Transport("A–B", "시작점 I · 끝점 O · 구간 해제 R", () => {
            if (seek.Start < 0) Mark(true); else if (seek.End < 0) Mark(false); else SetRange(-1, -1);
        });
        seek.Seek = (frame, exact) => Go(frame + Offset, exact);
        Controls.AddRange(new Control[] { screen, Header, seek, time });
        Resize += delegate { Arrange(); };
        Clear();
    }
    Button Transport(string label, string hint, Action click)
    {
        var b = FrameReview.ActionButton(label, 40, delegate { click(); });
        tips.SetToolTip(b, hint);
        Controls.Add(b);
        return b;
    }
    void Arrange()
    {
        int h = Font.Height + 14, top = h + 10, bottom = still ? 0 : h + 30;
        Header.SetBounds(0, 0, Width, top);
        int w = (int)(h * 2.6);
        Open.SetBounds(Width - w - 7, 5, w, h);
        Solo.SetBounds(Open.Left - w - 5, 5, w, h);
        name.SetBounds(10, 0, Math.Max(0, (reference ? Solo.Left : Open.Left) - 16), top);
        screen.SetBounds(0, top, Width, Math.Max(1, Height - top - bottom));
        seek.Visible = time.Visible = !still;
        seek.SetBounds(0, Height - bottom, Width, 23);
        int x = 7;
        foreach (var b in new[] { prev, play, next, speed, mute, repeat, range }) {
            int width = b == prev || b == next || b == play ? h + 3 : h * 17 / 10;
            bool optional = b == speed || b == mute || b == repeat || b == range;
            b.Visible = !still && (!optional || Width - x > width + h * 4);
            if (optional && Width - x <= width + h * 4) continue;
            b.SetBounds(x, Height - h - 6, width, h);
            x += width + 4;
        }
        time.SetBounds(x, Height - h - 6, Math.Max(0, Width - x - 10), h);
    }

    public void Clear()
    {
        if (mpv != null) mpv.Command("stop");
        active = false;
        still = false;
        Arrange();
        loaded = Solo.Enabled = false;
        paused = true;
        play.Text = "▶";
        name.Text = reference ? "B    레퍼런스" : "A    작업 영상";
        empty.Text = reference ? "여기에 레퍼런스 영상이나 이미지를 놓으세요" : "영상을 끌어 놓거나 Ctrl + O로 열기\r\n\r\n기존 작업과 피드백은 상단의 내 PC 작업에서 열 수 있습니다.";
        empty.Visible = true;
        seek.Frame = seek.Last = Offset = 0;
        seek.Start = seek.End = -1;
        seek.Marks = new int[0];
        range.Text = "A–B";
        time.Text = "";
        seek.Invalidate();
    }
    public void LoadFile(string file, string title, bool auto, int? offset = null, int frame = 0, double from = 0, double to = 0)
    {
        if (!File.Exists(file)) throw new IOException("파일을 찾을 수 없습니다.");
        if (mpv == null) mpv = new Mpv(screen.Handle);
        project = offset.HasValue;
        Zoom(0);
        still = false;
        Arrange();
        Offset = offset ?? 0;
        initial = project ? Math.Max(0, frame - Offset) / 30.0 : from;
        start = from;
        end = to;
        loaded = false;
        autoplay = auto;
        paused = true;
        seek.Frame = seek.Last = 0;
        seek.Marks = new int[0];
        SetRange(-1, -1);
        name.Text = (reference ? "⠿   B    " : "A    ") + title;
        empty.Visible = false;
        time.Text = "여는 중…";
        Solo.Enabled = true;
        mpv.Set("loop-file", loop ? "inf" : "no");
        mpv.Set("mute", muted ? "yes" : "no");
        mpv.Set("speed", Mpv.Number(speeds[speedIndex]));
        mpv.Load(file);
        active = true;
    }
    public void Marks(int[] frames) { seek.Marks = frames.Select(n => n - Offset).Where(n => n >= 0).ToArray(); seek.Invalidate(); }
    public void Tick()
    {
        if (mpv == null || !active) return;
        mpv.Poll();
        if (mpv.Failed) {
            Clear();
            empty.Text = "이 파일을 재생할 수 없습니다. 파일 형식을 확인하세요.";
            return;
        }
        if (!mpv.Ready) return;
        if (!loaded) {
            loaded = true;
            fps = project ? 30 : mpv.Read("container-fps", 30);
            if (fps <= 0 || fps > 1000) fps = 30;
            seek.Last = (int)Math.Max(0, Math.Round(mpv.Read("duration") * fps) - 1);
            still = seek.Last == 0;
            Arrange();
            if (end > start) SetRange((int)Math.Round(start * fps), (int)Math.Round(end * fps) - 1);
            if (initial > 0) Go(Offset + (int)Math.Round(initial * fps), true);
            Pause(!autoplay || seek.Last == 0);
            seek.Frame = -1;
        }
        if (!seek.Capture) {
            int frame = Math.Max(0, Math.Min(seek.Last, (int)Math.Round(mpv.Read("time-pos") * fps)));
            if (frame != seek.Frame) {
                seek.Frame = frame;
                time.Text = (Width > Font.Height * 31 ? Mpv.Number(Math.Round(fps, 2)) + " fps     " : "") + Frame + " / " + (seek.Last + Offset) + " f";
                seek.Invalidate();
                if (FrameChanged != null) FrameChanged(Frame);
            }
        }
        if (!paused && !loop && mpv.Text("eof-reached") == "yes") Pause(true);
    }
    public void Pause(bool value)
    {
        paused = value;
        if (mpv != null) mpv.Set("pause", paused ? "yes" : "no");
        play.Text = paused ? "▶" : "Ⅱ";
        play.BackColor = paused ? Color.FromArgb(67, 87, 185) : Color.FromArgb(44, 55, 95);
    }
    public void Toggle()
    {
        if (!loaded || seek.Last == 0) return;
        if (paused && seek.Frame == seek.Last) Go(Offset, true);
        Pause(!paused);
    }
    public void ToggleMute()
    {
        muted = !muted;
        mute.Text = muted ? "무음" : "소리";
        if (mpv != null) mpv.Set("mute", muted ? "yes" : "no");
    }
    public void Zoom(int direction)
    {
        if (mpv == null) return;
        zoom = direction == 0 ? 0 : Math.Max(0, Math.Min(12, zoom + direction));
        mpv.Set("video-zoom", Mpv.Number(zoom * 0.25));
    }
    public void Go(int frame, bool exact)
    {
        if (!loaded) return;
        Pause(true);
        int local = Math.Max(0, Math.Min(seek.Last, frame - Offset));
        mpv.Command("seek", Mpv.Number(local / fps), exact ? "absolute+exact" : "absolute+keyframes");
        if (!exact) { seek.Frame = local; seek.Invalidate(); }
    }
    public void Step(int direction)
    {
        if (!loaded) return;
        Pause(true);
        if (direction < 0 && seek.Frame == 0 || direction > 0 && seek.Frame == seek.Last) return;
        mpv.Command(direction < 0 ? "frame-back-step" : "frame-step");
    }
    public void Mark(bool first)
    {
        if (!loaded) return;
        if (first) SetRange(seek.Frame, -1);
        else if (seek.Frame >= Math.Max(0, seek.Start)) SetRange(Math.Max(0, seek.Start), seek.Frame);
    }
    public void SetRange(int a, int b)
    {
        seek.Start = a;
        seek.End = b;
        range.Text = a < 0 ? "A–B" : b < 0 ? "B 지정" : "해제";
        if (mpv != null) {
            mpv.Set("ab-loop-b", "no");
            mpv.Set("ab-loop-a", b < 0 ? "no" : Mpv.Number(a / fps));
            if (b >= 0) mpv.Set("ab-loop-b", Mpv.Number((b + 1) / fps));
        }
        seek.Invalidate();
    }
    public Task Shutdown()
    {
        var engine = mpv;
        active = loaded = false;
        mpv = null;
        return engine == null ? Task.CompletedTask : Task.Run((Action)engine.Dispose);
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { Shutdown(); tips.Dispose(); }
        base.Dispose(disposing);
    }
}
