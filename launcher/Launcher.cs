// SPDX-License-Identifier: GPL-3.0-only
// Poe2BP-Launcher.exe — Lightweight Native Windows Self-Updating Bootstrapper & Silent Launcher
// Compiles out-of-the-box with built-in .NET Framework 4.8 csc.exe (C# 5 compatible, /target:winexe)
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Net.Http;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

[assembly: AssemblyTitle("Poe2BP")]
[assembly: AssemblyDescription("Poe2BP — Path of Exile 2 Build Planner & AI Consultant")]
[assembly: AssemblyProduct("Poe2BP")]
[assembly: AssemblyVersion("2.1.1.0")]
[assembly: AssemblyFileVersion("2.1.1.0")]

namespace Poe2BPLauncher
{
    internal static class NativeMethods
    {
        public const string AppUserModelId = "Poe2BP.Desktop";
        public const string UninstallRegSubKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Poe2BP";

        [DllImport("shell32.dll", SetLastError = true)]
        public static extern int SetCurrentProcessExplicitAppUserModelID([MarshalAs(UnmanagedType.LPWStr)] string AppID);

        [DllImport("shell32.dll")]
        public static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);
    }

    internal sealed class LauncherOptions
    {
        public string DataDir;
        public string UvZipUrl;
        public string AppZipUrl;
        public string CommitsApiUrl;
        public bool NoShortcut;
        public bool Uninstall;
        public string ShortcutTargetDir;
        public string ReportFile;
        public List<string> AppArgs;

        public static LauncherOptions Parse(string[] args)
        {
            LauncherOptions opts = new LauncherOptions();
            string envDataDir = Environment.GetEnvironmentVariable("POE2BP_LAUNCHER_DATA_DIR");
            if (!String.IsNullOrWhiteSpace(envDataDir))
            {
                opts.DataDir = Path.GetFullPath(envDataDir.Trim());
            }
            else
            {
                opts.DataDir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "Poe2BP"
                );
            }

            opts.UvZipUrl = "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip";
            opts.AppZipUrl = "https://github.com/Amizael/Poe2BP/archive/refs/heads/main.zip";
            opts.CommitsApiUrl = "https://api.github.com/repos/Amizael/Poe2BP/commits/main";
            opts.NoShortcut = false;
            opts.Uninstall = false;
            opts.ShortcutTargetDir = null;
            opts.ReportFile = null;
            opts.AppArgs = new List<string>();

            for (int i = 0; i < args.Length; i++)
            {
                string a = args[i];
                if (a == "--data-dir" && i + 1 < args.Length)
                {
                    opts.DataDir = Path.GetFullPath(args[++i]);
                }
                else if (a == "--uv-zip-url" && i + 1 < args.Length)
                {
                    opts.UvZipUrl = args[++i];
                }
                else if (a == "--app-zip-url" && i + 1 < args.Length)
                {
                    opts.AppZipUrl = args[++i];
                }
                else if (a == "--commits-api-url" && i + 1 < args.Length)
                {
                    opts.CommitsApiUrl = args[++i];
                }
                else if (a == "--no-shortcut")
                {
                    opts.NoShortcut = true;
                }
                else if (a == "--uninstall")
                {
                    opts.Uninstall = true;
                }
                else if (a == "--create-shortcut-dir" && i + 1 < args.Length)
                {
                    opts.ShortcutTargetDir = Path.GetFullPath(args[++i]);
                }
                else if (a == "--report-file" && i + 1 < args.Length)
                {
                    opts.ReportFile = Path.GetFullPath(args[++i]);
                }
                else if (a == "--app-arg" && i + 1 < args.Length)
                {
                    opts.AppArgs.Add(args[++i]);
                }
            }
            return opts;
        }
    }

    internal sealed class GoldProgressBar : Control
    {
        private int _percent;

        public GoldProgressBar()
        {
            this.SetStyle(
                ControlStyles.UserPaint | ControlStyles.AllPaintingInWmPaint | ControlStyles.OptimizedDoubleBuffer,
                true
            );
            this._percent = 5;
        }

        public int Percent
        {
            get { return _percent; }
            set
            {
                int clamped = Math.Max(0, Math.Min(100, value));
                if (_percent != clamped)
                {
                    _percent = clamped;
                    this.Invalidate();
                }
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            Rectangle rect = this.ClientRectangle;
            using (SolidBrush trackBrush = new SolidBrush(Color.FromArgb(34, 27, 21)))
            using (Pen borderPen = new Pen(Color.FromArgb(74, 58, 38), 1))
            {
                e.Graphics.FillRectangle(trackBrush, rect);
                int fillWidth = (int)Math.Round((rect.Width - 2) * (_percent / 100.0));
                if (fillWidth > 0)
                {
                    using (SolidBrush goldBrush = new SolidBrush(Color.FromArgb(214, 168, 90)))
                    {
                        e.Graphics.FillRectangle(goldBrush, new Rectangle(1, 1, fillWidth, rect.Height - 2));
                    }
                }
                e.Graphics.DrawRectangle(borderPen, 0, 0, rect.Width - 1, rect.Height - 1);
            }
        }
    }

    internal sealed class SplashForm : Form
    {
        private static readonly Encoding Utf8NoBom = new UTF8Encoding(false);
        private readonly LauncherOptions _opts;
        private readonly Label _statusLabel;
        private readonly Label _subLabel;
        private readonly GoldProgressBar _progressBar;
        private readonly Stopwatch _stopwatch;

        public int ExitCodeValue;

        public SplashForm(LauncherOptions opts)
        {
            _opts = opts;
            _stopwatch = Stopwatch.StartNew();
            ExitCodeValue = 0;

            this.Text = "Poe2BP";
            this.FormBorderStyle = FormBorderStyle.None;
            this.StartPosition = FormStartPosition.CenterScreen;
            this.ClientSize = new Size(476, 204);
            this.BackColor = Color.FromArgb(13, 11, 10);
            this.ForeColor = Color.FromArgb(232, 223, 210);
            this.DoubleBuffered = true;
            this.ShowInTaskbar = true;
            try
            {
                Icon assocIcon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
                if (assocIcon != null)
                {
                    this.Icon = assocIcon;
                }
            }
            catch
            {
            }

            Label titleLabel = new Label();
            titleLabel.Text = "◆ Poe2BP — Path of Exile 2 Build Planner";
            titleLabel.Font = new Font("Georgia", 13.0f, FontStyle.Bold);
            titleLabel.ForeColor = Color.FromArgb(214, 168, 90);
            titleLabel.Location = new Point(24, 24);
            titleLabel.Size = new Size(428, 28);
            this.Controls.Add(titleLabel);

            Label tagLabel = new Label();
            tagLabel.Text = "Motor Headless PoB2 1.0 · poe2brain · Consultor Gemini BYOK";
            tagLabel.Font = new Font("Segoe UI", 8.75f, FontStyle.Regular);
            tagLabel.ForeColor = Color.FromArgb(166, 153, 138);
            tagLabel.Location = new Point(26, 54);
            tagLabel.Size = new Size(424, 20);
            this.Controls.Add(tagLabel);

            _statusLabel = new Label();
            _statusLabel.Text = "Inicializando ambiente isolado...";
            _statusLabel.Font = new Font("Segoe UI", 9.5f, FontStyle.Regular);
            _statusLabel.ForeColor = Color.FromArgb(232, 223, 210);
            _statusLabel.Location = new Point(26, 96);
            _statusLabel.Size = new Size(424, 22);
            this.Controls.Add(_statusLabel);

            _progressBar = new GoldProgressBar();
            _progressBar.Location = new Point(26, 126);
            _progressBar.Size = new Size(424, 14);
            _progressBar.Percent = 6;
            this.Controls.Add(_progressBar);

            _subLabel = new Label();
            _subLabel.Text = _opts.DataDir;
            _subLabel.Font = new Font("Consolas", 7.75f, FontStyle.Regular);
            _subLabel.ForeColor = Color.FromArgb(130, 118, 104);
            _subLabel.Location = new Point(26, 152);
            _subLabel.Size = new Size(424, 20);
            _subLabel.AutoEllipsis = true;
            this.Controls.Add(_subLabel);

            this.Shown += OnSplashShown;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            using (Pen goldBorder = new Pen(Color.FromArgb(118, 88, 42), 2))
            {
                e.Graphics.DrawRectangle(goldBorder, 1, 1, this.ClientSize.Width - 2, this.ClientSize.Height - 2);
            }
        }

        private void UpdateUi(string status, int percent, string subText)
        {
            if (this.IsDisposed)
                return;
            if (this.InvokeRequired)
            {
                this.BeginInvoke(new Action<string, int, string>(UpdateUi), status, percent, subText);
                return;
            }
            if (status != null)
                _statusLabel.Text = status;
            if (percent >= 0)
                _progressBar.Percent = percent;
            if (subText != null)
                _subLabel.Text = subText;
        }

        private async void OnSplashShown(object sender, EventArgs e)
        {
            bool bootstrapped = false;
            bool updated = false;
            bool uvSynced = false;
            string prevSha = "";
            string curSha = "";
            string healthUrl = "";
            int childPid = 0;
            string errorMsg = "";

            try
            {
                Directory.CreateDirectory(_opts.DataDir);
                string binDir = Path.Combine(_opts.DataDir, "bin");
                string pythonDir = Path.Combine(_opts.DataDir, "python");
                string appDir = Path.Combine(_opts.DataDir, "app");
                string cacheDir = Path.Combine(_opts.DataDir, "cache");
                string uvExe = Path.Combine(binDir, "uv.exe");
                string shaFile = Path.Combine(_opts.DataDir, "current_sha.txt");
                string lockHashFile = Path.Combine(_opts.DataDir, "uv_lock_sha256.txt");
                string runtimeFile = Path.Combine(_opts.DataDir, "runtime_state.json");
                string shortcutMarker = Path.Combine(_opts.DataDir, "shortcut_prompted.txt");

                Directory.CreateDirectory(binDir);
                Directory.CreateDirectory(pythonDir);
                Directory.CreateDirectory(cacheDir);

                if (File.Exists(shaFile))
                {
                    prevSha = File.ReadAllText(shaFile, Utf8NoBom).Trim();
                    curSha = prevSha;
                }

                // ---------------- STEP 1: First-run Bootstrap ----------------
                if (!File.Exists(uvExe))
                {
                    bootstrapped = true;
                    UpdateUi("Passo 1/4: Baixando gerenciador isolado uv...", 12, _opts.UvZipUrl);
                    string tmpUvZip = Path.Combine(_opts.DataDir, "uv_download.zip");
                    await Task.Run(() => DownloadFileWithProgress(_opts.UvZipUrl, tmpUvZip, 12, 28));

                    UpdateUi("Extraindo uv.exe...", 30, binDir);
                    await Task.Run(() => ExtractSingleBinaryFromZip(tmpUvZip, "uv.exe", uvExe));
                    SafeDeleteFile(tmpUvZip);
                }

                string pyprojectPath = Path.Combine(appDir, "pyproject.toml");
                if (!File.Exists(pyprojectPath))
                {
                    bootstrapped = true;
                    UpdateUi("Passo 1/4: Consultando versão atual no GitHub...", 34, _opts.CommitsApiUrl);
                    string initialRemoteSha = await Task.Run(() => FetchRemoteCommitSha(_opts.CommitsApiUrl, 3000));

                    UpdateUi("Passo 1/4: Baixando código do Poe2BP...", 38, _opts.AppZipUrl);
                    string tmpAppZip = Path.Combine(_opts.DataDir, "app_bootstrap.zip");
                    await Task.Run(() => DownloadFileWithProgress(_opts.AppZipUrl, tmpAppZip, 38, 55));

                    UpdateUi("Extraindo aplicação em ambiente isolado...", 58, appDir);
                    await Task.Run(() => ExtractAndSwapAppDirectory(tmpAppZip, appDir, _opts.DataDir));
                    SafeDeleteFile(tmpAppZip);

                    UpdateUi("Passo 1/4: Instalando Python 3.12 portátil (1ª abertura)...", 64, pythonDir);
                    await Task.Run(() => EnsureIsolatedPython312(uvExe, pythonDir, appDir, cacheDir));

                    UpdateUi("Passo 1/4: Sincronizando pacotes (poe2brain, FastAPI, PoB2)...", 74, appDir);
                    await Task.Run(() => RunUvSyncFrozen(uvExe, pythonDir, appDir, cacheDir));
                    uvSynced = true;

                    string lockPath = Path.Combine(appDir, "uv.lock");
                    if (File.Exists(lockPath))
                    {
                        File.WriteAllText(lockHashFile, ComputeFileSha256(lockPath), Utf8NoBom);
                    }
                    if (!String.IsNullOrEmpty(initialRemoteSha))
                    {
                        curSha = initialRemoteSha;
                        File.WriteAllText(shaFile, curSha, Utf8NoBom);
                    }
                }
                else
                {
                    // ---------------- STEP 2: Fast 2s Auto-Update Check ----------------
                    UpdateUi("Verificando atualizações (GitHub SHA)...", 20, "Timeout máx. 2s");
                    string remoteSha = await Task.Run(() => FetchRemoteCommitSha(_opts.CommitsApiUrl, 2000));

                    if (!String.IsNullOrEmpty(remoteSha) &&
                        !String.Equals(remoteSha, prevSha, StringComparison.OrdinalIgnoreCase))
                    {
                        updated = true;
                        UpdateUi("Nova versão encontrada! Atualizando Poe2BP...", 35, remoteSha.Substring(0, Math.Min(8, remoteSha.Length)));
                        string tmpUpdateZip = Path.Combine(_opts.DataDir, "app_update.zip");
                        await Task.Run(() => DownloadFileWithProgress(_opts.AppZipUrl, tmpUpdateZip, 35, 62));

                        UpdateUi("Aplicando atualização atômica (preservando dados)...", 68, appDir);
                        await Task.Run(() => ExtractAndSwapAppDirectory(tmpUpdateZip, appDir, _opts.DataDir));
                        SafeDeleteFile(tmpUpdateZip);

                        string oldLockHash = File.Exists(lockHashFile) ? File.ReadAllText(lockHashFile, Utf8NoBom).Trim() : "";
                        string lockPath = Path.Combine(appDir, "uv.lock");
                        string newLockHash = File.Exists(lockPath) ? ComputeFileSha256(lockPath) : "";
                        string venvPythonw = Path.Combine(appDir, ".venv", "Scripts", "pythonw.exe");

                        if (!File.Exists(venvPythonw) || !String.Equals(oldLockHash, newLockHash, StringComparison.OrdinalIgnoreCase))
                        {
                            UpdateUi("uv.lock alterado — sincronizando dependências...", 76, "uv sync --frozen");
                            await Task.Run(() => EnsureIsolatedPython312(uvExe, pythonDir, appDir, cacheDir));
                            await Task.Run(() => RunUvSyncFrozen(uvExe, pythonDir, appDir, cacheDir));
                            uvSynced = true;
                            if (!String.IsNullOrEmpty(newLockHash))
                            {
                                File.WriteAllText(lockHashFile, newLockHash, Utf8NoBom);
                            }
                        }

                        curSha = remoteSha;
                        File.WriteAllText(shaFile, curSha, Utf8NoBom);
                    }
                    else
                    {
                        string venvPythonw = Path.Combine(appDir, ".venv", "Scripts", "pythonw.exe");
                        if (!File.Exists(venvPythonw))
                        {
                            UpdateUi("Reparando ambiente virtual Python...", 60, appDir);
                            await Task.Run(() => EnsureIsolatedPython312(uvExe, pythonDir, appDir, cacheDir));
                            await Task.Run(() => RunUvSyncFrozen(uvExe, pythonDir, appDir, cacheDir));
                            uvSynced = true;
                        }
                    }
                }

                // ---------------- STEP 3: Silent Launch & /api/health Handshake ----------------
                UpdateUi("Iniciando servidor local seguro e janela Poe2BP...", 88, "Aguardando GET /api/health -> 200 OK");
                SafeDeleteFile(runtimeFile);

                Process childProc = StartSilentBackend(appDir, pythonDir, cacheDir, runtimeFile);
                childPid = childProc != null ? childProc.Id : 0;
                healthUrl = await Task.Run(() => WaitForBackendHealthOk(runtimeFile, childProc, _opts.DataDir, 45000));
                UpdateUi("Poe2BP pronto!", 100, healthUrl);

                // ---------------- STEP 4: Per-User Windows App Installation (Start Menu, Icon & Installed Apps) ----------------
                string installedExe;
                string installedIco;
                EnsureInstalledBinaryAndIcon(appDir, out installedExe, out installedIco);

                if (!String.IsNullOrEmpty(_opts.ShortcutTargetDir))
                {
                    Directory.CreateDirectory(_opts.ShortcutTargetDir);
                    CreateShortcutFile(Path.Combine(_opts.ShortcutTargetDir, "Poe2BP.lnk"), installedExe, installedIco);
                }
                else if (!_opts.NoShortcut)
                {
                    string startMenuDir = Environment.GetFolderPath(Environment.SpecialFolder.Programs);
                    bool startMenuNewlyCreated = false;
                    if (!String.IsNullOrEmpty(startMenuDir))
                    {
                        string startMenuLnk = Path.Combine(startMenuDir, "Poe2BP.lnk");
                        startMenuNewlyCreated = !File.Exists(startMenuLnk);
                        CreateShortcutFile(startMenuLnk, installedExe, installedIco);
                    }

                    RegisterPerUserInstalledApp(installedExe, installedIco, _opts.DataDir);
                    if (startMenuNewlyCreated)
                    {
                        try
                        {
                            NativeMethods.SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
                        }
                        catch
                        {
                        }
                    }

                    string desktopPromptMarker = Path.Combine(_opts.DataDir, "desktop_shortcut_v2.txt");
                    if (String.IsNullOrEmpty(_opts.ReportFile) && !File.Exists(desktopPromptMarker))
                    {
                        File.WriteAllText(desktopPromptMarker, DateTime.UtcNow.ToString("o"), Utf8NoBom);
                        DialogResult dr = MessageBox.Show(
                            this,
                            "O Poe2BP foi instalado no seu Menu Iniciar com ícone próprio!\n\nDeseja criar um atalho também na Área de Trabalho?",
                            "Poe2BP instalado no Windows",
                            MessageBoxButtons.YesNo,
                            MessageBoxIcon.Question
                        );
                        if (dr == DialogResult.Yes)
                        {
                            string desktopDir = Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory);
                            if (!String.IsNullOrEmpty(desktopDir))
                            {
                                CreateShortcutFile(Path.Combine(desktopDir, "Poe2BP.lnk"), installedExe, installedIco);
                            }
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                ExitCodeValue = 1;
                errorMsg = ex.Message;
                LogLauncherError(ex.ToString());
                if (String.IsNullOrEmpty(_opts.ReportFile))
                {
                    MessageBox.Show(
                        this,
                        "Falha ao iniciar o Poe2BP:\n\n" + ex.Message + "\n\nVerifique launcher.log em " + _opts.DataDir,
                        "Erro no Poe2BP Launcher",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Error
                    );
                }
            }
            finally
            {
                _stopwatch.Stop();
                if (!String.IsNullOrEmpty(_opts.ReportFile))
                {
                    WriteLauncherReport(
                        _opts.ReportFile,
                        ExitCodeValue == 0,
                        _stopwatch.ElapsedMilliseconds,
                        bootstrapped,
                        updated,
                        uvSynced,
                        prevSha,
                        curSha,
                        healthUrl,
                        childPid,
                        errorMsg
                    );
                }
                this.Close();
            }
        }

        private void DownloadFileWithProgress(string url, string destinationPath, int startPct, int endPct)
        {
            SafeDeleteFile(destinationPath);
            Uri uri = new Uri(url);
            if (uri.IsFile)
            {
                File.Copy(uri.LocalPath, destinationPath, true);
                UpdateUi(null, endPct, null);
                return;
            }

            using (HttpClientHandler handler = new HttpClientHandler())
            {
                handler.AllowAutoRedirect = true;
                if (uri.IsLoopback)
                {
                    handler.UseProxy = false;
                }
                using (HttpClient client = new HttpClient(handler))
                {
                    client.Timeout = TimeSpan.FromMinutes(4);
                    client.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent", "Poe2BP-Launcher/2.0");

                    using (HttpResponseMessage resp = client.GetAsync(uri, HttpCompletionOption.ResponseHeadersRead).GetAwaiter().GetResult())
                    {
                        resp.EnsureSuccessStatusCode();
                        long? totalBytes = resp.Content.Headers.ContentLength;
                        using (Stream netStream = resp.Content.ReadAsStreamAsync().GetAwaiter().GetResult())
                        using (FileStream fileStream = new FileStream(destinationPath, FileMode.Create, FileAccess.Write, FileShare.None))
                        {
                            byte[] buffer = new byte[65536];
                            long totalRead = 0;
                            int read;
                            while ((read = netStream.Read(buffer, 0, buffer.Length)) > 0)
                            {
                                fileStream.Write(buffer, 0, read);
                                totalRead += read;
                                if (totalBytes.HasValue && totalBytes.Value > 0)
                                {
                                    double ratio = (double)totalRead / (double)totalBytes.Value;
                                    int pct = startPct + (int)Math.Round((endPct - startPct) * ratio);
                                    UpdateUi(null, pct, null);
                                }
                            }
                        }
                    }
                }
            }
            UpdateUi(null, endPct, null);
        }

        private static string FetchRemoteCommitSha(string commitsApiUrl, int timeoutMs)
        {
            try
            {
                Uri uri = new Uri(commitsApiUrl);
                string body;
                if (uri.IsFile)
                {
                    if (!File.Exists(uri.LocalPath))
                        return "";
                    body = File.ReadAllText(uri.LocalPath, Utf8NoBom);
                }
                else
                {
                    HttpWebRequest req = (HttpWebRequest)WebRequest.Create(uri);
                    if (uri.IsLoopback)
                    {
                        req.Proxy = null;
                    }
                    req.Method = "GET";
                    req.Timeout = timeoutMs;
                    req.ReadWriteTimeout = timeoutMs;
                    req.UserAgent = "Poe2BP-Launcher/2.0";
                    req.Accept = "application/vnd.github.v3+json";
                    using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                    using (StreamReader reader = new StreamReader(resp.GetResponseStream(), Utf8NoBom))
                    {
                        body = reader.ReadToEnd();
                    }
                }

                Match m = Regex.Match(body, "\"sha\"\\s*:\\s*\"([0-9a-fA-F]{7,40})\"");
                if (m.Success)
                {
                    return m.Groups[1].Value.Trim();
                }
                string trimmed = body.Trim();
                if (Regex.IsMatch(trimmed, "^[0-9a-fA-F]{7,40}$"))
                {
                    return trimmed;
                }
            }
            catch
            {
                // Offline, timeout, or GitHub rate limit: degrade gracefully and launch offline!
            }
            return "";
        }

        private static void ExtractSingleBinaryFromZip(string zipPath, string targetFileName, string destinationExe)
        {
            using (ZipArchive archive = ZipFile.OpenRead(zipPath))
            {
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    if (String.Equals(Path.GetFileName(entry.FullName), targetFileName, StringComparison.OrdinalIgnoreCase))
                    {
                        SafeDeleteFile(destinationExe);
                        entry.ExtractToFile(destinationExe, true);
                        return;
                    }
                }
            }
            throw new FileNotFoundException("Não foi possível localizar " + targetFileName + " no arquivo baixado.");
        }

        private static void ExtractAndSwapAppDirectory(string zipPath, string appDir, string dataDir)
        {
            string stagingDir = Path.Combine(dataDir, "app_staging");
            string oldDir = Path.Combine(dataDir, "app_old");

            SafeDeleteDirectory(stagingDir);
            SafeDeleteDirectory(oldDir);
            Directory.CreateDirectory(stagingDir);

            ZipFile.ExtractToDirectory(zipPath, stagingDir);

            // GitHub archives extract into a single top-level folder (e.g. Poe2BP-main/); unwrap if present
            string stagedRoot = stagingDir;
            string[] subDirs = Directory.GetDirectories(stagingDir);
            string[] rootFiles = Directory.GetFiles(stagingDir);
            if (subDirs.Length == 1 && rootFiles.Length == 0)
            {
                stagedRoot = subDirs[0];
            }

            // Preserve existing .venv across code updates so fast updates skip recreating .venv
            string existingVenv = Path.Combine(appDir, ".venv");
            string stagedVenv = Path.Combine(stagedRoot, ".venv");
            if (Directory.Exists(existingVenv) && !Directory.Exists(stagedVenv))
            {
                try
                {
                    Directory.Move(existingVenv, stagedVenv);
                }
                catch
                {
                    // If locked, uv sync --frozen will rebuild .venv cleanly
                }
            }

            if (Directory.Exists(appDir))
            {
                Directory.Move(appDir, oldDir);
            }
            Directory.Move(stagedRoot, appDir);

            SafeDeleteDirectory(oldDir);
            SafeDeleteDirectory(stagingDir);
        }

        private static void EnsureIsolatedPython312(string uvExe, string pythonDir, string appDir, string cacheDir)
        {
            int findCode = RunHiddenProcess(uvExe, "python find 3.12", appDir, pythonDir, cacheDir, false);
            if (findCode != 0)
            {
                RunHiddenProcess(uvExe, "python install 3.12", appDir, pythonDir, cacheDir, true);
            }
        }

        private static void RunUvSyncFrozen(string uvExe, string pythonDir, string appDir, string cacheDir)
        {
            RunHiddenProcess(uvExe, "sync --frozen --python 3.12", appDir, pythonDir, cacheDir, true);
        }

        private static int RunHiddenProcess(
            string fileName,
            string arguments,
            string workingDir,
            string pythonDir,
            string cacheDir,
            bool throwOnError
        )
        {
            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = fileName;
            psi.Arguments = arguments;
            psi.WorkingDirectory = workingDir;
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.RedirectStandardOutput = true;
            psi.RedirectStandardError = true;
            psi.EnvironmentVariables["UV_PYTHON_INSTALL_DIR"] = pythonDir;
            psi.EnvironmentVariables["UV_CACHE_DIR"] = Path.Combine(cacheDir, "uv_cache");
            psi.EnvironmentVariables["POE2BRAIN_CACHE_DIR"] = cacheDir;

            using (Process proc = Process.Start(psi))
            {
                string stdout = proc.StandardOutput.ReadToEnd();
                string stderr = proc.StandardError.ReadToEnd();
                proc.WaitForExit();
                if (throwOnError && proc.ExitCode != 0)
                {
                    throw new InvalidOperationException(
                        String.Format("Comando '{0} {1}' falhou (código {2}): {3}", Path.GetFileName(fileName), arguments, proc.ExitCode, stderr + " " + stdout)
                    );
                }
                return proc.ExitCode;
            }
        }

        private Process StartSilentBackend(string appDir, string pythonDir, string cacheDir, string runtimeFile)
        {
            string pythonw = Path.Combine(appDir, ".venv", "Scripts", "pythonw.exe");
            string pythonConsole = Path.Combine(appDir, ".venv", "Scripts", "python.exe");
            string exeToRun = File.Exists(pythonw) ? pythonw : pythonConsole;
            if (!File.Exists(exeToRun))
            {
                throw new FileNotFoundException("Python do ambiente virtual não encontrado em: " + exeToRun);
            }

            StringBuilder argBuilder = new StringBuilder("-m backend.main");
            foreach (string extra in _opts.AppArgs)
            {
                argBuilder.Append(" ");
                if (extra.IndexOf(' ') >= 0 || extra.IndexOf('"') >= 0)
                {
                    argBuilder.Append("\"").Append(extra.Replace("\"", "\\\"")).Append("\"");
                }
                else
                {
                    argBuilder.Append(extra);
                }
            }

            ProcessStartInfo psi = new ProcessStartInfo();
            psi.FileName = exeToRun;
            psi.Arguments = argBuilder.ToString();
            psi.WorkingDirectory = appDir;
            psi.CreateNoWindow = true;
            psi.UseShellExecute = false;
            psi.WindowStyle = ProcessWindowStyle.Hidden;
            psi.EnvironmentVariables["PYTHONPATH"] = appDir;
            psi.EnvironmentVariables["POE2BP_DATA_DIR"] = _opts.DataDir;
            psi.EnvironmentVariables["POE2BP_RUNTIME_FILE"] = runtimeFile;
            psi.EnvironmentVariables["POE2BRAIN_CACHE_DIR"] = cacheDir;
            psi.EnvironmentVariables["UV_PYTHON_INSTALL_DIR"] = pythonDir;

            return Process.Start(psi);
        }

        private static string WaitForBackendHealthOk(string runtimeFile, Process childProc, string dataDir, int timeoutMs)
        {
            Stopwatch sw = Stopwatch.StartNew();
            string discoveredUrl = "";

            while (sw.ElapsedMilliseconds < timeoutMs)
            {
                if (childProc != null)
                {
                    try
                    {
                        if (childProc.HasExited)
                        {
                            string logPath = Path.Combine(dataDir, "backend.log");
                            string logTail = "";
                            if (File.Exists(logPath))
                            {
                                logTail = File.ReadAllText(logPath, Utf8NoBom);
                                if (logTail.Length > 1200)
                                {
                                    logTail = logTail.Substring(logTail.Length - 1200);
                                }
                            }
                            throw new InvalidOperationException(
                                String.Format("Processo backend encerrou prematuramente (código {0}). Log: {1}", childProc.ExitCode, logTail)
                            );
                        }
                    }
                    catch (InvalidOperationException)
                    {
                        throw;
                    }
                    catch
                    {
                    }
                }

                if (String.IsNullOrEmpty(discoveredUrl) && File.Exists(runtimeFile))
                {
                    try
                    {
                        string rtJson = File.ReadAllText(runtimeFile, Utf8NoBom);
                        Match m = Regex.Match(rtJson, "\"health_url\"\\s*:\\s*\"([^\"]+)\"");
                        if (m.Success)
                        {
                            discoveredUrl = m.Groups[1].Value.Trim();
                        }
                    }
                    catch
                    {
                    }
                }

                if (!String.IsNullOrEmpty(discoveredUrl))
                {
                    try
                    {
                        HttpWebRequest req = (HttpWebRequest)WebRequest.Create(discoveredUrl);
                        req.Proxy = null;
                        req.Method = "GET";
                        req.Timeout = 1200;
                        using (HttpWebResponse resp = (HttpWebResponse)req.GetResponse())
                        {
                            if ((int)resp.StatusCode == 200)
                            {
                                return discoveredUrl;
                            }
                        }
                    }
                    catch
                    {
                    }
                }

                Thread.Sleep(25);
            }

            throw new TimeoutException("Tempo esgotado aguardando o servidor local do Poe2BP responder 200 OK em /api/health.");
        }

        private void EnsureInstalledBinaryAndIcon(string appDir, out string installedExe, out string installedIco)
        {
            installedExe = Path.Combine(_opts.DataDir, "Poe2BP.exe");
            installedIco = Path.Combine(_opts.DataDir, "poe2bp.ico");
            string currentExe = Application.ExecutablePath;

            try
            {
                if (!String.Equals(Path.GetFullPath(currentExe), Path.GetFullPath(installedExe), StringComparison.OrdinalIgnoreCase))
                {
                    File.Copy(currentExe, installedExe, true);
                }
            }
            catch
            {
                if (!File.Exists(installedExe))
                {
                    installedExe = currentExe;
                }
            }

            try
            {
                string repoIco = Path.Combine(appDir, "assets", "poe2bp.ico");
                if (File.Exists(repoIco))
                {
                    File.Copy(repoIco, installedIco, true);
                }
                else if (!File.Exists(installedIco))
                {
                    Icon assoc = Icon.ExtractAssociatedIcon(currentExe);
                    if (assoc != null)
                    {
                        using (FileStream fs = new FileStream(installedIco, FileMode.Create, FileAccess.Write))
                        {
                            assoc.Save(fs);
                        }
                    }
                }
            }
            catch
            {
            }
        }

        private static void RegisterPerUserInstalledApp(string installedExe, string installedIco, string dataDir)
        {
            try
            {
                using (RegistryKey key = Registry.CurrentUser.CreateSubKey(NativeMethods.UninstallRegSubKey))
                {
                    if (key == null)
                        return;
                    key.SetValue("DisplayName", "Poe2BP — Path of Exile 2 Build Planner", RegistryValueKind.String);
                    key.SetValue("DisplayIcon", File.Exists(installedIco) ? installedIco : installedExe, RegistryValueKind.String);
                    key.SetValue("DisplayVersion", "2.1.1", RegistryValueKind.String);
                    key.SetValue("Publisher", "Poe2BP Open Source (GPL-3.0)", RegistryValueKind.String);
                    key.SetValue("InstallLocation", dataDir, RegistryValueKind.String);
                    key.SetValue("UninstallString", "\"" + installedExe + "\" --uninstall", RegistryValueKind.String);
                    key.SetValue("NoModify", 1, RegistryValueKind.DWord);
                    key.SetValue("NoRepair", 1, RegistryValueKind.DWord);
                }
            }
            catch
            {
            }
        }

        private static void CreateShortcutFile(string lnkPath, string targetExePath, string iconPath)
        {
            try
            {
                string exePath = !String.IsNullOrEmpty(targetExePath) && File.Exists(targetExePath)
                    ? targetExePath
                    : Application.ExecutablePath;
                Type shellType = Type.GetTypeFromProgID("WScript.Shell");
                if (shellType == null)
                    return;
                object shell = Activator.CreateInstance(shellType);
                object shortcut = shellType.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { lnkPath });
                Type scType = shortcut.GetType();
                scType.InvokeMember("TargetPath", BindingFlags.SetProperty, null, shortcut, new object[] { exePath });
                scType.InvokeMember("WorkingDirectory", BindingFlags.SetProperty, null, shortcut, new object[] { Path.GetDirectoryName(exePath) });
                scType.InvokeMember("Description", BindingFlags.SetProperty, null, shortcut, new object[] { "Poe2BP — Path of Exile 2 Build Planner & AI Consultant" });
                string iconLoc = (!String.IsNullOrEmpty(iconPath) && File.Exists(iconPath)) ? (iconPath + ",0") : (exePath + ",0");
                scType.InvokeMember("IconLocation", BindingFlags.SetProperty, null, shortcut, new object[] { iconLoc });
                scType.InvokeMember("Save", BindingFlags.InvokeMethod, null, shortcut, null);
            }
            catch
            {
            }
        }

        private static string ComputeFileSha256(string path)
        {
            using (SHA256 sha = SHA256.Create())
            using (FileStream fs = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(fs);
                StringBuilder sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++)
                {
                    sb.Append(hash[i].ToString("x2"));
                }
                return sb.ToString();
            }
        }

        private void LogLauncherError(string details)
        {
            try
            {
                Directory.CreateDirectory(_opts.DataDir);
                string logFile = Path.Combine(_opts.DataDir, "launcher.log");
                File.AppendAllText(
                    logFile,
                    String.Format("[{0}] {1}{2}", DateTime.UtcNow.ToString("o"), details, Environment.NewLine),
                    Utf8NoBom
                );
            }
            catch
            {
            }
        }

        private static string EscapeJsonString(string s)
        {
            if (s == null)
                return "";
            return s.Replace("\\", "\\\\").Replace("\"", "\\\"").Replace("\r", "\\r").Replace("\n", "\\n");
        }

        private static void WriteLauncherReport(
            string reportPath,
            bool ok,
            long elapsedMs,
            bool bootstrapped,
            bool updated,
            bool uvSynced,
            string prevSha,
            string curSha,
            string healthUrl,
            int childPid,
            string errorMsg
        )
        {
            try
            {
                string dir = Path.GetDirectoryName(reportPath);
                if (!String.IsNullOrEmpty(dir))
                    Directory.CreateDirectory(dir);

                string json = String.Format(
                    "{{\n  \"ok\": {0},\n  \"elapsed_ms\": {1},\n  \"bootstrapped\": {2},\n  \"updated\": {3},\n  \"uv_synced\": {4},\n  \"previous_sha\": \"{5}\",\n  \"current_sha\": \"{6}\",\n  \"health_url\": \"{7}\",\n  \"child_pid\": {8},\n  \"error\": \"{9}\"\n}}\n",
                    ok ? "true" : "false",
                    elapsedMs,
                    bootstrapped ? "true" : "false",
                    updated ? "true" : "false",
                    uvSynced ? "true" : "false",
                    EscapeJsonString(prevSha),
                    EscapeJsonString(curSha),
                    EscapeJsonString(healthUrl),
                    childPid,
                    EscapeJsonString(errorMsg)
                );
                File.WriteAllText(reportPath, json, Utf8NoBom);
            }
            catch
            {
            }
        }

        private static void SafeDeleteFile(string path)
        {
            try
            {
                if (File.Exists(path))
                    File.Delete(path);
            }
            catch
            {
            }
        }

        private static void SafeDeleteDirectory(string path)
        {
            if (!Directory.Exists(path))
                return;
            for (int attempt = 0; attempt < 4; attempt++)
            {
                try
                {
                    Directory.Delete(path, true);
                    return;
                }
                catch
                {
                    Thread.Sleep(120);
                }
            }
        }
    }

    internal static class Program
    {
        private static int RunUninstaller(string dataDir)
        {
            DialogResult dr = MessageBox.Show(
                "Deseja desinstalar o Poe2BP do Windows e remover todos os arquivos locais em:\n" + dataDir + " ?",
                "Desinstalar Poe2BP",
                MessageBoxButtons.YesNo,
                MessageBoxIcon.Question
            );
            if (dr != DialogResult.Yes)
                return 0;

            try
            {
                string startMenuLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Programs), "Poe2BP.lnk");
                if (File.Exists(startMenuLnk))
                    File.Delete(startMenuLnk);
            }
            catch { }

            try
            {
                string desktopLnk = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), "Poe2BP.lnk");
                if (File.Exists(desktopLnk))
                    File.Delete(desktopLnk);
            }
            catch { }

            try
            {
                Registry.CurrentUser.DeleteSubKeyTree(NativeMethods.UninstallRegSubKey, false);
            }
            catch { }

            try
            {
                NativeMethods.SHChangeNotify(0x08000000, 0, IntPtr.Zero, IntPtr.Zero);
            }
            catch { }

            try
            {
                ProcessStartInfo psi = new ProcessStartInfo();
                psi.FileName = "cmd.exe";
                psi.Arguments = "/c ping 127.0.0.1 -n 2 > nul & rmdir /s /q \"" + dataDir + "\"";
                psi.CreateNoWindow = true;
                psi.UseShellExecute = false;
                psi.WindowStyle = ProcessWindowStyle.Hidden;
                Process.Start(psi);
            }
            catch { }

            MessageBox.Show("O Poe2BP foi removido do Menu Iniciar e do Windows.", "Poe2BP Desinstalado", MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }

        [STAThread]
        private static int Main(string[] args)
        {
            try
            {
                NativeMethods.SetCurrentProcessExplicitAppUserModelID(NativeMethods.AppUserModelId);
            }
            catch
            {
            }

            ServicePointManager.SecurityProtocol = SecurityProtocolType.Tls12;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);

            LauncherOptions opts = LauncherOptions.Parse(args);
            if (opts.Uninstall)
            {
                return RunUninstaller(opts.DataDir);
            }

            using (SplashForm splash = new SplashForm(opts))
            {
                Application.Run(splash);
                return splash.ExitCodeValue;
            }
        }
    }
}
