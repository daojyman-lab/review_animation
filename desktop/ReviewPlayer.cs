using System;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using System.Windows.Forms;

internal sealed class ReviewPlayer : Panel
{
    readonly ClipPane main = new ClipPane(false), reference = new ClipPane(true);
    readonly Panel top = new Panel(), notes = new Panel();
    readonly Label title = new Label { TextAlign = ContentAlignment.MiddleLeft, ForeColor = Color.White, AutoEllipsis = true, UseMnemonic = false };
    readonly Label count = new Label { TextAlign = ContentAlignment.MiddleLeft, ForeColor = Color.LightSteelBlue };
    readonly Panel feed = new Panel { AutoScroll = true };
    readonly Button library, share, help, list, fold, enlarge;
    readonly Timer clock = new Timer { Interval = 40 };
    bool solo, folded, large;
    ReviewSource source;
    int generation;
    const string VideoFilter = "*.mp4;*.mov;*.mkv;*.avi;*.webm;*.m4v;*.wmv;*.mpg;*.mpeg;*.mxf";
    const string ImageFilter = "*.png;*.jpg;*.jpeg;*.webp;*.bmp;*.gif";
    ClipPane Active { get { return solo ? reference : main; } }

    public ReviewPlayer(EventHandler projects, EventHandler sharing)
    {
        Dock = DockStyle.Fill;
        BackColor = Color.FromArgb(12, 14, 19);
        top.BackColor = Color.FromArgb(20, 23, 31);
        notes.BackColor = main.BackColor;
        library = FrameReview.ActionButton(sharing == null ? "공유 작업" : "내 PC 작업", 96, projects, true);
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
                "피드백을 선택하면 영상이 해당 프레임에서 멈춥니다.\r\n" +
                "피드백 편집과 그림, 외부 링크는 작업 화면에서 확인하세요.", "프레임 리뷰   ·   단축키");
        });
        top.Controls.AddRange(new Control[] { library, share, title, enlarge, help });
        fold = FrameReview.ActionButton("접기", 60, delegate { folded = !folded; Arrange(); });
        list = FrameReview.ActionButton("목록", 80, ShowReferences);
        list.Visible = false;
        notes.Controls.AddRange(new Control[] { count, feed, fold, list });
        Controls.AddRange(new Control[] { main, reference, notes, top });
        main.Open.Click += delegate { Choose(false); };
        reference.Open.Click += delegate { Choose(true); };
        main.FileDropped += file => OpenFile(file, false);
        reference.FileDropped += file => OpenFile(file, true);
        reference.TitleDropped += point => { if (!solo && main.ContainsDrop(point)) SetSolo(true); };
        reference.Solo.Click += delegate { SetSolo(!solo); };
        main.FrameChanged += Highlight;
        clock.Tick += delegate {
            if (!solo) main.Tick();
            reference.Tick();
        };
        VisibleChanged += delegate { clock.Enabled = Visible; if (Visible) Arrange(); };
        Resize += delegate { Arrange(); };
        FontChanged += delegate { Arrange(); };
        feed.SizeChanged += delegate { LayoutNotes(); };
        title.Text = "FRAME REVIEW     /     플레이어";
        SetNotes(new ReviewSource.Note[0]);
        clock.Start();
    }

    void Arrange()
    {
        int u = Font.Height + 14, h = u + 14, gap = 5;
        top.SetBounds(0, 0, Width, h);
        library.SetBounds(8, 7, 3 * u, u);
        share.SetBounds(library.Right + 5, 7, 3 * u, u);
        help.SetBounds(Width - u - 8, 7, u, u);
        enlarge.SetBounds(help.Left - u * 3 - 5, 7, u * 3, u);
        int left = (share.Visible ? share.Right : library.Right) + 14;
        title.SetBounds(left, 0, Math.Max(0, enlarge.Left - left), h);
        int space = Height - h - gap;
        notes.Visible = !large;
        reference.Visible = !large || solo;
        main.Visible = !solo;
        if (large) {
            Active.SetBounds(0, h + gap, Width, space);
            return;
        }
        bool stack = Width < Height || Width < 28 * u;
        int rail = stack ? Width : Math.Max(12 * u, Width * 37 / 100);
        int noteHeight = folded ? h : Math.Max(3 * u, Math.Min(13 * u,
            (int)(space * (solo ? (stack ? 0.30 : 1) : (stack ? 0.22 : 0.46)))));
        if (!stack && solo && !folded) noteHeight = space;
        notes.SetBounds(Width - rail, Height - noteHeight, rail, noteHeight);
        fold.Text = folded ? "펼치기" : "접기";
        fold.SetBounds(rail - 2 * u - 7, 7, 2 * u, u);
        list.SetBounds(fold.Left - 4 * u - 5, 7, 4 * u, u);
        count.SetBounds(12, 0, Math.Max(0, (list.Visible ? list.Left : fold.Left) - 16), h);
        feed.SetBounds(0, h, rail, Math.Max(0, noteHeight - h));
        feed.Visible = !folded;
        int y = h + gap;
        if (solo) {
            reference.SetBounds(0, y, stack || folded ? Width : Width - rail - gap,
                stack || folded ? space - noteHeight - gap : space);
        } else if (stack) {
            int both = space - noteHeight - gap * 2;
            int first = both * 54 / 100;
            main.SetBounds(0, y, Width, first);
            reference.SetBounds(0, y + first + gap, Width, both - first);
        } else {
            main.SetBounds(0, y, Width - rail - gap, space);
            reference.SetBounds(Width - rail, y, rail, space - noteHeight - gap);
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
            generation++;
            if (isRef) {
                SetLarge(false);
                reference.LoadFile(path, Path.GetFileName(path), false);
            } else {
                SetSolo(false);
                main.LoadFile(path, Path.GetFileName(path), true);
                if (source != null) {
                    reference.Clear();
                    source.Dispose();
                    source = null;
                }
                title.Text = Path.GetFileName(path);
                list.Visible = false;
                SetNotes(new ReviewSource.Note[0]);
            }
            Arrange();
        } catch (Exception ex) { Error(ex); }
    }

    public async Task OpenWork(ReviewSource next)
    {
        var selection = next.Current;
        var versions = next.Data.versions.Where(v => v.views.Length > 0);
        var version = versions.FirstOrDefault(v => v.id == selection.version) ?? versions.Last();
        var view = version.views.FirstOrDefault(v => v.id == selection.view) ?? version.views[0];
        string video = await next.Video(view);
        if (IsDisposed) { next.Dispose(); return; }
        SetLarge(false);
        SetSolo(false);
        main.LoadFile(video, "V" + version.number + "    " + view.name, false, view.offset, selection.frame);
        reference.Clear();
        generation++;
        if (source != null) source.Dispose();
        source = next;
        title.Text = Convert.ToString(next.Data.work["name"]) + "    /    V" + version.number;
        selection.version = version.id;
        var entries = next.Data.feedback.Where(n => n.versionId == version.id && (n.viewId == null || n.viewId == view.id)).ToArray();
        SetNotes(entries);
        var refs = References();
        list.Text = "레퍼런스  " + refs.Length + "  ▾";
        list.Visible = refs.Length > 0;
        folded = false;
        Arrange();
        if (refs.Length > 0) SelectReference(refs.FirstOrDefault(r => r.frame == selection.frame) ??
            refs.FirstOrDefault(r => !r.frame.HasValue) ?? refs[0], false);
    }
    ReviewSource.Reference[] References()
    {
        return source.Data.references.Where(r => (r.kind == "image" || r.kind == "video") &&
            (r.versionId == null || r.versionId == source.Current.version)).ToArray();
    }
    void ShowReferences(object sender, EventArgs e)
    {
        if (source == null) return;
        var menu = new ContextMenuStrip();
        foreach (var item in References()) {
            menu.Items.Add((item.kind == "video" ? "영상    " : "이미지    ") + item, null, delegate { SelectReference(item); });
        }
        menu.Closed += delegate { BeginInvoke(new Action(menu.Dispose)); };
        menu.Show(list, 0, list.Height);
    }
    async void SelectReference(ReviewSource.Reference item, bool jump = true)
    {
        int current = ++generation;
        try {
            string path = await source.Media(item);
            if (generation == current && !IsDisposed) {
                reference.LoadFile(path, item.ToString(), false, null, 0, item.start ?? 0, item.end ?? 0);
                if (jump && item.frame.HasValue) main.Go(item.frame.Value, true);
            }
        } catch (Exception ex) { if (generation == current && !IsDisposed) Error(ex); }
    }
    void SetNotes(ReviewSource.Note[] entries)
    {
        feed.SuspendLayout();
        while (feed.Controls.Count > 0) feed.Controls[0].Dispose();
        count.Text = "피드백    " + entries.Length;
        main.Marks(entries.Where(n => n.frame.HasValue).Select(n => n.frame.Value).ToArray());
        if (entries.Length == 0) {
            feed.Controls.Add(new Label {
                Text = source == null ? "내 PC 작업이나 공유 작업을 열면 프레임별 피드백이 여기에 표시됩니다." : "이 화면에 등록된 피드백이 없습니다.",
                ForeColor = Color.SlateGray, UseMnemonic = false
            });
        }
        foreach (var note in entries) {
            var label = new Label {
                Tag = note, ForeColor = Color.Gainsboro, UseMnemonic = false,
                Cursor = note.frame.HasValue ? Cursors.Hand : Cursors.Default,
                Text = (note.done ? "✓  " : "") + (note.parentId == null ? "" : "↳  ") +
                    (note.frame.HasValue ? note.frame + (note.endFrame.HasValue ? "–" + note.endFrame : "") + "f     " : "") +
                    note.author + "\r\n" + (string.IsNullOrWhiteSpace(note.text) ? "그림 피드백 · 작업 화면에서 확인" : note.text)
            };
            label.Click += delegate {
                if (!note.frame.HasValue) return;
                SetSolo(false);
                main.Go(note.frame.Value, true);
            };
            feed.Controls.Add(label);
        }
        LayoutNotes();
        feed.ResumeLayout();
        Highlight(main.Frame);
    }
    void LayoutNotes()
    {
        feed.SuspendLayout();
        feed.AutoScrollPosition = Point.Empty;
        int width = Math.Max(80, feed.Width - 16 - SystemInformation.VerticalScrollBarWidth);
        int y = feed.AutoScrollPosition.Y;
        foreach (Control row in feed.Controls) {
            row.Padding = new Padding(10, 8, 10, 8);
            int h = TextRenderer.MeasureText(row.Text, Font, new Size(width - 20, 0), TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix).Height;
            row.SetBounds(8, y, width, h + 22);
            y += row.Height + 5;
        }
        feed.ResumeLayout();
    }
    void Highlight(int frame)
    {
        foreach (Control row in feed.Controls) {
            var n = row.Tag as ReviewSource.Note;
            bool active = n != null && n.frame <= frame && frame <= (n.endFrame ?? n.frame);
            row.BackColor = active ? Color.FromArgb(48, 65, 123) : Color.FromArgb(32, 36, 46);
        }
    }
    void Error(Exception ex) { MessageBox.Show(this, ex.Message, "재생할 수 없습니다."); }
    public Task Shutdown()
    {
        generation++;
        clock.Stop();
        return Task.WhenAll(main.Shutdown(), reference.Shutdown());
    }
    protected override void Dispose(bool disposing)
    {
        if (disposing) { generation++; clock.Dispose(); }
        base.Dispose(disposing);
        if (disposing && source != null) { source.Dispose(); source = null; }
    }
}
