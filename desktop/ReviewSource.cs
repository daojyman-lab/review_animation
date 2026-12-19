using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using Microsoft.Web.WebView2.Core;

// Only the authorized work API supplies the review. Never pass a cookie, URL or
// path supplied by a shared page to the native decoder.
internal sealed class ReviewSource : IDisposable
{
    internal class Selection {
        public string work { get; set; }
        public string version { get; set; }
        public string view { get; set; }
        public int frame { get; set; }
    }
    internal class Camera {
        public string id { get; set; }
        public string name { get; set; }
        public int offset { get; set; }
    }
    internal class Version {
        public string id { get; set; }
        public int number { get; set; }
        public Camera[] views { get; set; }
    }
    internal class Note {
        public string versionId { get; set; }
        public string viewId { get; set; }
        public string author { get; set; }
        public string text { get; set; }
        public string parentId { get; set; }
        public int? frame { get; set; }
        public int? endFrame { get; set; }
        public bool done { get; set; }
    }
    internal class Reference {
        public string id { get; set; }
        public string versionId { get; set; }
        public string title { get; set; }
        public string kind { get; set; }
        public double? start { get; set; }
        public double? end { get; set; }
        public int? frame { get; set; }
        public override string ToString() { return (frame.HasValue ? frame + "f   " : "") + title; }
    }
    internal class Payload {
        public Version[] versions { get; set; }
        public Note[] feedback { get; set; }
        public Reference[] references { get; set; }
        public Dictionary<string, object> work { get; set; }
    }

    readonly HttpClient http;
    readonly string query;
    readonly string local;
    readonly Dictionary<string, string> files = new Dictionary<string, string>();
    const int MaxJson = 32 * 1024 * 1024;
    public Selection Current;
    public Payload Data;
    bool disposed;

    static string Id(string id)
    {
        if (id == null || !Regex.IsMatch(id, @"\A[a-zA-Z0-9_-]{1,128}\z")) throw new InvalidDataException("작업 ID를 확인하세요.");
        return id;
    }

    ReviewSource(Uri page, string localFolder)
    {
        local = localFolder;
        var share = Regex.Match(page.AbsolutePath, @"^/s/([a-zA-Z0-9_-]+)/?$");
        query = share.Success ? "?share=" + share.Groups[1].Value : "";
        var handler = new HttpClientHandler { AllowAutoRedirect = false, UseProxy = !page.IsLoopback, UseCookies = false };
        http = new HttpClient(handler) {
            BaseAddress = new Uri(page, "/"), MaxResponseContentBufferSize = MaxJson, Timeout = TimeSpan.FromMinutes(3)
        };
    }

    public static async Task<ReviewSource> Open(CoreWebView2 core, Uri page, string local)
    {
        var source = new ReviewSource(page, local);
        try {
            var json = new JavaScriptSerializer { MaxJsonLength = MaxJson };
            // Older shared servers do not include data-work. Use their last work API request.
            string selection = await core.ExecuteScriptAsync(@"(() => {
              const review = document.querySelector('.review');
              if (!review) return null;
              const d = review.dataset;
              const req = performance.getEntriesByType('resource').reverse()
                .map(e => new URL(e.name)).find(u => u.origin === location.origin && /^\/api\/works\/[\w-]+$/.test(u.pathname));
              return {work:d.work || req?.pathname.split('/').pop(), version:d.version, view:d.view, frame:Number(d.frame)||0};
            })()");
            source.Current = json.Deserialize<Selection>(selection);
            if (source.Current == null || source.Current.work == null) throw new Exception("먼저 재생할 작업을 선택해 주세요.");
            if (source.query == "") {
                var cookies = await core.CookieManager.GetCookiesAsync(source.http.BaseAddress.AbsoluteUri);
                var session = cookies.FirstOrDefault(c => c.Name == "fr_session");
                if (session == null) throw new Exception("먼저 로그인해 주세요.");
                source.http.DefaultRequestHeaders.Add("Cookie", "fr_session=" + session.Value);
            }
            var raw = await source.http.GetStringAsync("api/works/" + Id(source.Current.work) + source.query);
            source.Data = json.Deserialize<Payload>(raw);
            if (source.Data == null || source.Data.versions == null || source.Data.feedback == null ||
                source.Data.references == null || !source.Data.versions.Any(v => v.views != null && v.views.Length > 0))
                throw new Exception("재생 가능한 작업 영상이 없습니다.");
            return source;
        } catch { source.Dispose(); throw; }
    }

    public Task<string> Video(Camera camera)
    {
        var id = Id(camera.id);
        if (local != null) return Task.FromResult(Path.Combine(local, "media", id + ".mp4"));
        return Download("api/media/" + id, ".mp4");
    }
    public Task<string> Media(Reference item)
    {
        return Download("api/refs/" + Id(item.id) + "/file", item.kind == "image" ? ".img" : ".mp4");
    }
    async Task<string> Download(string route, string extension)
    {
        string path;
        if (files.TryGetValue(route, out path)) return path;
        path = Path.Combine(Path.GetTempPath(), "FrameReview-" + Guid.NewGuid().ToString("N") + extension);
        try {
            using (var res = await http.GetAsync(route + query, HttpCompletionOption.ResponseHeadersRead)) {
                res.EnsureSuccessStatusCode();
                using (var input = await res.Content.ReadAsStreamAsync())
                using (var output = new FileStream(path, FileMode.CreateNew, FileAccess.Write, FileShare.None, 81920, true)) {
                    var buffer = new byte[81920];
                    int n;
                    while ((n = await input.ReadAsync(buffer, 0, buffer.Length)) > 0) {
                        if (disposed) throw new OperationCanceledException();
                        if (output.Length + n > 2L * 1024 * 1024 * 1024) throw new IOException("공유 영상은 2GB까지 열 수 있습니다.");
                        await output.WriteAsync(buffer, 0, n);
                    }
                }
            }
            if (disposed) throw new OperationCanceledException();
            if (files.ContainsKey(route)) { File.Delete(path); return files[route]; }
            files.Add(route, path);
            return path;
        } catch { Remove(path); throw; }
    }
    static void Remove(string path)
    {
        try { File.Delete(path); } catch (IOException) { } catch (UnauthorizedAccessException) { }
    }
    public void Dispose()
    {
        disposed = true;
        http.Dispose();
        foreach (string path in files.Values) Remove(path);
        files.Clear();
    }
}
