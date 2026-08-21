using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class ApolloAtlasLauncher
{
    private static readonly string AppRoot = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
    private static readonly string RootPrefix = AppRoot.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
    private static readonly Dictionary<string, string> MimeTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        { ".html", "text/html; charset=utf-8" },
        { ".js", "text/javascript; charset=utf-8" },
        { ".css", "text/css; charset=utf-8" },
        { ".json", "application/json; charset=utf-8" },
        { ".webp", "image/webp" },
        { ".png", "image/png" },
        { ".jpg", "image/jpeg" },
        { ".jpeg", "image/jpeg" },
        { ".svg", "image/svg+xml" },
        { ".ico", "image/x-icon" },
        { ".txt", "text/plain; charset=utf-8" }
    };

    private static TcpListener listener;
    private static volatile bool stopping;
    private static NotifyIcon trayIcon;
    private static string appUrl;

    [STAThread]
    private static void Main(string[] args)
    {
        try
        {
            Run(args);
        }
        catch (Exception error)
        {
            string logPath = Path.Combine(AppRoot, "AtlasFromSouls error.txt");
            try { File.WriteAllText(logPath, error.ToString(), Encoding.UTF8); } catch { }
            MessageBox.Show(
                "AtlasFromSouls could not start. Details were saved beside the app.",
                "AtlasFromSouls",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
        }
    }

    private static void Run(string[] args)
    {
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);

        if (!File.Exists(Path.Combine(AppRoot, "index.html")))
        {
            MessageBox.Show(
                "AtlasFromSouls needs to stay inside its application folder beside index.html.",
                "AtlasFromSouls",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        bool forceNew = Array.Exists(args, delegate(string value) {
            return String.Equals(value, "--force-new", StringComparison.OrdinalIgnoreCase);
        });
        string existingUrl = forceNew ? null : FindRunningAtlas();
        if (existingUrl != null)
        {
            OpenBrowser(existingUrl);
            return;
        }

        int port = StartListener();
        if (port == 0)
        {
            MessageBox.Show(
                "AtlasFromSouls could not start its local viewer. Try closing another copy first.",
                "AtlasFromSouls",
                MessageBoxButtons.OK,
                MessageBoxIcon.Error);
            return;
        }

        appUrl = "http://127.0.0.1:" + port + "/";
        Thread serverThread = new Thread(ServerLoop);
        serverThread.IsBackground = true;
        serverThread.Name = "AtlasFromSouls local viewer";
        serverThread.Start();

        ContextMenuStrip menu = new ContextMenuStrip();
        ToolStripMenuItem openItem = new ToolStripMenuItem("Open AtlasFromSouls");
        openItem.Click += delegate { OpenBrowser(appUrl); };
        ToolStripMenuItem exitItem = new ToolStripMenuItem("Exit");
        exitItem.Click += delegate { StopAndExit(); };
        menu.Items.Add(openItem);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(exitItem);

        trayIcon = new NotifyIcon();
        trayIcon.Icon = SystemIcons.Application;
        trayIcon.Text = "AtlasFromSouls";
        trayIcon.ContextMenuStrip = menu;
        trayIcon.Visible = true;
        trayIcon.DoubleClick += delegate { OpenBrowser(appUrl); };

        OpenBrowser(appUrl);
        Application.Run();
    }

    private static string FindRunningAtlas()
    {
        for (int port = 18777; port <= 18786; port++)
        {
            try
            {
                HttpWebRequest request = (HttpWebRequest)WebRequest.Create("http://127.0.0.1:" + port + "/");
                request.Method = "GET";
                request.Timeout = 250;
                request.ReadWriteTimeout = 250;
                using (HttpWebResponse response = (HttpWebResponse)request.GetResponse())
                using (StreamReader reader = new StreamReader(response.GetResponseStream(), Encoding.UTF8))
                {
                    char[] buffer = new char[4096];
                    int count = reader.Read(buffer, 0, buffer.Length);
                    string start = new string(buffer, 0, count);
                    if (start.IndexOf("AtlasFromSouls", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        start.IndexOf("APOLLO ATLAS", StringComparison.OrdinalIgnoreCase) >= 0 ||
                        start.IndexOf("Apollo Atlas", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return "http://127.0.0.1:" + port + "/";
                    }
                }
            }
            catch
            {
                // Nothing listening here, or it is not Apollo Atlas.
            }
        }
        return null;
    }

    private static int StartListener()
    {
        for (int port = 18777; port <= 18786; port++)
        {
            TcpListener candidate = null;
            try
            {
                candidate = new TcpListener(IPAddress.Loopback, port);
                candidate.Start(32);
                listener = candidate;
                return port;
            }
            catch
            {
                if (candidate != null)
                {
                    try { candidate.Stop(); } catch { }
                }
            }
        }
        return 0;
    }

    private static void ServerLoop()
    {
        while (!stopping)
        {
            try
            {
                TcpClient client = listener.AcceptTcpClient();
                ThreadPool.QueueUserWorkItem(delegate { HandleClient(client); });
            }
            catch
            {
                if (!stopping) Thread.Sleep(100);
            }
        }
    }

    private static void HandleClient(TcpClient client)
    {
        using (client)
        {
            NetworkStream stream = null;
            try
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 15000;
                stream = client.GetStream();

                byte[] requestBuffer = new byte[32768];
                int requestLength = 0;
                while (requestLength < requestBuffer.Length)
                {
                    int read = stream.Read(requestBuffer, requestLength, requestBuffer.Length - requestLength);
                    if (read <= 0) break;
                    requestLength += read;
                    if (HeadersComplete(requestBuffer, requestLength)) break;
                }

                string requestText = Encoding.ASCII.GetString(requestBuffer, 0, requestLength);
                string[] lines = requestText.Split(new[] { "\r\n" }, StringSplitOptions.None);
                string[] parts = lines.Length == 0 ? new string[0] : lines[0].Split(' ');
                if (parts.Length < 3 || (parts[0] != "GET" && parts[0] != "HEAD"))
                {
                    SendResponse(stream, 405, "Method Not Allowed", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Method not allowed"), false);
                    return;
                }

                bool headOnly = parts[0] == "HEAD";
                string requestPath = parts[1].Split('?')[0];
                string relative = Uri.UnescapeDataString(requestPath).TrimStart('/').Replace('/', Path.DirectorySeparatorChar);
                if (String.IsNullOrWhiteSpace(relative)) relative = "index.html";
                string filePath = Path.GetFullPath(Path.Combine(AppRoot, relative));

                if (!filePath.StartsWith(RootPrefix, StringComparison.OrdinalIgnoreCase))
                {
                    SendResponse(stream, 403, "Forbidden", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Forbidden"), headOnly);
                    return;
                }
                if (!File.Exists(filePath))
                {
                    SendResponse(stream, 404, "Not Found", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Not found"), headOnly);
                    return;
                }

                byte[] body = File.ReadAllBytes(filePath);
                string extension = Path.GetExtension(filePath);
                string contentType;
                if (!MimeTypes.TryGetValue(extension, out contentType)) contentType = "application/octet-stream";
                SendResponse(stream, 200, "OK", contentType, body, headOnly);
            }
            catch
            {
                if (stream != null)
                {
                    try
                    {
                        SendResponse(stream, 500, "Internal Server Error", "text/plain; charset=utf-8", Encoding.UTF8.GetBytes("Server error"), false);
                    }
                    catch { }
                }
            }
        }
    }

    private static bool HeadersComplete(byte[] buffer, int length)
    {
        for (int i = 3; i < length; i++)
        {
            if (buffer[i - 3] == 13 && buffer[i - 2] == 10 && buffer[i - 1] == 13 && buffer[i] == 10) return true;
        }
        return false;
    }

    private static void SendResponse(Stream stream, int statusCode, string statusText, string contentType, byte[] body, bool headOnly)
    {
        if (body == null) body = new byte[0];
        string headers =
            "HTTP/1.1 " + statusCode + " " + statusText + "\r\n" +
            "Content-Type: " + contentType + "\r\n" +
            "Content-Length: " + body.Length + "\r\n" +
            "Connection: close\r\n" +
            "X-Content-Type-Options: nosniff\r\n\r\n";
        byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
        stream.Write(headerBytes, 0, headerBytes.Length);
        if (!headOnly && body.Length > 0) stream.Write(body, 0, body.Length);
        stream.Flush();
    }

    private static void OpenBrowser(string url)
    {
        try
        {
            string edge = FindBrowserExecutable(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Microsoft\Edge\Application\msedge.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Microsoft\Edge\Application\msedge.exe")
            });

            string chrome = FindBrowserExecutable(new[]
            {
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86), @"Google\Chrome\Application\chrome.exe"),
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), @"Google\Chrome\Application\chrome.exe")
            });

            string browser = edge ?? chrome;
            if (browser != null)
            {
                ProcessStartInfo appInfo = new ProcessStartInfo(browser);
                appInfo.Arguments = "--app=\"" + url + "\" --start-maximized";
                appInfo.UseShellExecute = true;
                Process.Start(appInfo);
                return;
            }

            ProcessStartInfo fallback = new ProcessStartInfo(url);
            fallback.UseShellExecute = true;
            Process.Start(fallback);
        }
        catch
        {
            Clipboard.SetText(url);
            MessageBox.Show(
                "AtlasFromSouls is running, but its app window could not be opened automatically.\n\n" +
                "Open this address:\n\n" + url + "\n\nThe address has also been copied.",
                "AtlasFromSouls");
        }
    }

    private static string FindBrowserExecutable(IEnumerable<string> candidates)
    {
        foreach (string candidate in candidates)
        {
            if (!String.IsNullOrWhiteSpace(candidate) && File.Exists(candidate)) return candidate;
        }
        return null;
    }

    private static void StopAndExit()
    {
        stopping = true;
        if (trayIcon != null) trayIcon.Visible = false;
        try { if (listener != null) listener.Stop(); } catch { }
        Application.Exit();
    }
}
