using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class ReviewPlayer : Panel
{
    readonly ClipPane main = new ClipPane(false), reference = new ClipPane(true);
    readonly Panel top = new Panel();
    readonly Label title = new Label { TextAlign = ContentAlignment.MiddleLeft, ForeColor = Color.White, AutoEllipsis = true, UseMnemonic = false };
    readonly Button library, share, help, enlarge;
    readonly Timer clock = new Timer { Interval = 40 };
    bool solo, large;
    const string VideoFilter = "*.mp4;*.mov;*.mkv;*.avi;*.webm;*.m4v;*.wmv;*.mpg;*.mpeg;*.mxf";
    const string ImageFilter = "*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif";
    ClipPane Active { get { return solo ? reference : main; } }

    public ReviewPlayer(EventHandler projects, EventHandler sharing)
    {
        Dock = DockStyle.Fill;
        BackColor = Color.FromArgb(12, 14, 19);
        top.BackColor = Color.FromArgb(20, 23, 31);
        library = FrameReview.ActionButton("← 작업 화면", 110, projects, true);
        share = FrameReview.ActionButton("공유 주소", 90, sharing);
        share.Visible = sharing != null;
        enlarge = FrameReview.ActionButton("크게 보기", 90, delegate { SetLarge(!large); });
        help = FrameReview.ActionButton("?", 36, delegate {
            MessageBox.Show(this, "Ctrl + O    영상 열기     /     Ctrl + R    레퍼런스 열기\r\n" +
                "Space    재생 · 정지     /     ←  →    한 프레임 이동\r\n" +
                "Shift + Space 또는 Shift + ←  →    레퍼런스 조작\r\n" +
                "Ctrl + Space    두 영상 함께 재생 · 정지\r\n" +
                "F    크게 보기     /     +  −  0    중앙 확대 · 축소 · 원래 크기\r\n" +
                "I    반복 시작     /     O    반복 끝     /     R    구간 해제\r\n" +
                "M    음소거     /     Tab    레퍼런스 단독 보기 · 복귀\r\n\r\n" +
                "레퍼런스 제목을 작업 화면으로 끌어도 단독으로 볼 수 있습니다.\r\n" +
                "프로젝트의 피드백과 편집 도구는 왼쪽 위에서 여세요.", "프레임 리뷰   ·   단축키");
        });
        top.Controls.AddRange(new Control[] { library, share, title, enlarge, help });
        Controls.AddRange(new Control[] { main, reference, top });
        main.Open.Click += delegate { Choose(false); };
        reference.Open.Click += delegate { Choose(true); };
        main.FileDropped += file => OpenFile(file, false);
        reference.FileDropped += file => OpenFile(file, true);
        reference.TitleDropped += point => { if (!solo && main.ContainsDrop(point)) SetSolo(true); };
        reference.Solo.Click += delegate { SetSolo(!solo); };
        clock.Tick += delegate {
            if (!solo) main.Tick();
            reference.Tick();
        };
        VisibleChanged += delegate { clock.Enabled = Visible; if (Visible) Arrange(); };
        Resize += delegate { Arrange(); };
        FontChanged += delegate { Arrange(); };
        title.Text = "FRAME REVIEW     /     플레이어";
    }

    void Arrange()
    {
        int u = Font.Height + 14, h = u + 14, gap = 5;
        top.SetBounds(0, 0, Width, h);
        library.SetBounds(8, 7, 4 * u, u);
        share.SetBounds(library.Right + 5, 7, 3 * u, u);
        help.SetBounds(Width - u - 8, 7, u, u);
        enlarge.SetBounds(help.Left - u * 3 - 5, 7, u * 3, u);
        int left = (share.Visible ? share.Right : library.Right) + 14;
        title.SetBounds(left, 0, Math.Max(0, enlarge.Left - left), h);
        int space = Height - h - gap;
        reference.Visible = !large || solo;
        main.Visible = !solo;
        if (large) {
            Active.SetBounds(0, h + gap, Width, space);
            return;
        }
        bool stack = Width < Height || Width < 28 * u;
        int rail = stack ? Width : Math.Max(12 * u, Width * 37 / 100);
        int y = h + gap;
        if (solo) {
            reference.SetBounds(0, y, Width, space);
        } else if (stack) {
            int both = space - gap;
            int first = both * 54 / 100;
            main.SetBounds(0, y, Width, first);
            reference.SetBounds(0, y + first + gap, Width, both - first);
        } else {
            main.SetBounds(0, y, Width - rail - gap, space);
            reference.SetBounds(Width - rail, y, rail, space);
        }
    }

    void SetLarge(bool value)
    {
        large = value;
        enlarge.Text = large ? "패널 열기" : "크게 보기";
        if (large && !solo) reference.Pause(true);
        Arrange();
    }
    void SetSolo(bool value)
    {
        if (value && !reference.HasMedia) return;
        if (value) main.Pause(true);
        else if (large) reference.Pause(true);
        solo = value;
        reference.Solo.Text = solo ? "작업 복귀" : "단독 보기";
        Arrange();
    }
    public void PauseAll() { main.Pause(true); reference.Pause(true); }
    public bool Shortcut(Keys key)
    {
        var clip = (key & Keys.Shift) != 0 ? reference : Active;
        if (key == (Keys.Control | Keys.O)) { Choose(false); return true; }
        if (key == (Keys.Control | Keys.R)) { Choose(true); return true; }
        if (key == (Keys.Control | Keys.Space)) {
            if (solo || large || !main.HasMedia || !reference.HasMedia) Active.Toggle();
            else if (!main.Paused || !reference.Paused) PauseAll();
            else { main.Toggle(); reference.Toggle(); }
            return true;
        }
        if ((key & (Keys.Alt | Keys.Control)) != 0) return false;
        switch (key & Keys.KeyCode) {
            case Keys.Space: clip.Toggle(); break;
            case Keys.Left: clip.Step(-1); break;
            case Keys.Right: clip.Step(1); break;
            case Keys.Home: clip.Go(clip.Offset, true); break;
            case Keys.M: clip.ToggleMute(); break;
            case Keys.F: SetLarge(!large); break;
            case Keys.Add: case Keys.Oemplus: clip.Zoom(1); break;
            case Keys.Subtract: case Keys.OemMinus: clip.Zoom(-1); break;
            case Keys.D0: case Keys.NumPad0: clip.Zoom(0); break;
            case Keys.I: clip.Mark(true); break;
            case Keys.O: clip.Mark(false); break;
            case Keys.R: clip.SetRange(-1, -1); break;
            case Keys.Tab: SetSolo(!solo); break;
            case Keys.Escape: if (large) SetLarge(false); else SetSolo(false); break;
            default: return false;
        }
        return true;
    }

    void Choose(bool isRef)
    {
        string filter = VideoFilter + (isRef ? ";" + ImageFilter : "");
        using (var dialog = new OpenFileDialog { Title = isRef ? "레퍼런스 열기" : "작업 영상 열기",
            Filter = "미디어 파일|" + filter, RestoreDirectory = true }) {
            if (dialog.ShowDialog(this) == DialogResult.OK) OpenFile(dialog.FileName, isRef);
        }
    }
    public void OpenFile(string path, bool isRef)
    {
        try {
            string types = VideoFilter + (isRef ? ";" + ImageFilter : "");
            if (!types.Split(';').Contains("*" + Path.GetExtension(path).ToLowerInvariant()))
                throw new Exception("지원하는 영상 또는 이미지 파일을 선택하세요.");
            if (isRef) {
                SetLarge(false);
                reference.LoadFile(path, Path.GetFileName(path), false);
            } else {
                SetSolo(false);
                main.LoadFile(path, Path.GetFileName(path), true);
                title.Text = Path.GetFileName(path);
            }
            Arrange();
        } catch (Exception ex) { Error(ex); }
    }

    void Error(Exception ex) { MessageBox.Show(this, ex.Message, "재생할 수 없습니다."); }
    public Task Shutdown()
    {
        clock.Stop();
        return Task.WhenAll(main.Shutdown(), reference.Shutdown());
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) clock.Dispose();
        base.Dispose(disposing);
    }
}
