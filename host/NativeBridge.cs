using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Security.AccessControl;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal static class NativeBridge
{
    private const int MaxFrameBytes = 768 * 1024;
    private const int BrowserReplyMs = 10000;
    private const int PipeIoMs = 3000;
    private const string NoShare = "In the Edge Agent Bridge toolbar, choose Share all websites or share the current tab.";
    private static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);

    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool CancelIoEx(SafePipeHandle handle, IntPtr overlapped);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool WaitNamedPipe(string name, uint milliseconds);

    private static SecurityIdentifier CurrentUser()
    {
        using (var identity = WindowsIdentity.GetCurrent())
            return identity.User;
    }

    private static string PipeName(SecurityIdentifier user)
    {
        return "EdgeAgentBridge.v1." + user.Value;
    }

    private static bool ConnectWhileShared(NamedPipeClientStream pipe, string pipeName)
    {
        var timer = Stopwatch.StartNew();
        while (true)
        {
            if (!WaitNamedPipe(@"\\.\pipe\" + pipeName, 1) && Marshal.GetLastWin32Error() == 2)
                return false;
            int remaining = BrowserReplyMs + PipeIoMs - (int)timer.ElapsedMilliseconds;
            if (remaining <= 0) throw new TimeoutException("The shared page is busy.");
            // A share can disappear between discovery and Connect. Only retry opening
            // the transport; no action has been sent at this point.
            try { pipe.Connect(Math.Min(150, remaining)); return true; }
            catch (TimeoutException) { }
            catch (IOException ex)
            {
                // .NET Framework can surface a busy pipe's wait timeout as IOException.
                int win32 = ex.HResult & 0xffff;
                if (win32 != 121 && win32 != 231 && win32 != 2) throw;
            }
        }
    }

    private static NamedPipeServerStream OpenServer()
    {
        SecurityIdentifier user = CurrentUser();
        var security = new PipeSecurity();
        security.SetOwner(user);
        security.SetAccessRuleProtection(true, false);
        security.AddAccessRule(new PipeAccessRule(new SecurityIdentifier(WellKnownSidType.NetworkSid, null),
            PipeAccessRights.FullControl, AccessControlType.Deny));
        security.AddAccessRule(new PipeAccessRule(user, PipeAccessRights.FullControl, AccessControlType.Allow));
        // Keep this sole instance alive between clients, including while a request is running.
        return new NamedPipeServerStream(PipeName(user), PipeDirection.InOut, 1,
            PipeTransmissionMode.Byte, PipeOptions.Asynchronous, 8192, 8192, security);
    }

    private static Dictionary<string, object> Failure(string message)
    {
        return new Dictionary<string, object> { { "ok", false }, { "error", message } };
    }

    private static Dictionary<string, object> SharingEnded(string name, string message)
    {
        if (name == "edge_status")
            return new Dictionary<string, object> {
                { "ok", true }, { "data", new Dictionary<string, object> { { "shared", false } } }
            };
        return Failure(message);
    }

    private static string Field(Dictionary<string, object> obj, string name)
    {
        object value;
        return obj.TryGetValue(name, out value) ? value as string : null;
    }

    private static JavaScriptSerializer Serializer()
    {
        return new JavaScriptSerializer { MaxJsonLength = MaxFrameBytes, RecursionLimit = 64 };
    }

    private static bool IsConnectionError(Exception ex)
    {
        return ex is IOException || ex is InvalidDataException || ex is ArgumentException ||
            ex is InvalidOperationException || ex is UnauthorizedAccessException || ex is TimeoutException ||
            ex is OperationCanceledException ||
            ex is FormatException || ex is InvalidCastException || ex is OverflowException;
    }

    // Each endpoint uses this pipe from one thread. Drain a cancelled operation before
    // disconnecting, so an old client's partial frame cannot consume the next client's bytes.
    private static bool WaitForIo(PipeStream pipe, IAsyncResult operation, int remainingMs)
    {
        if (operation.AsyncWaitHandle.WaitOne(Math.Max(0, remainingMs)))
            return true;
        CancelIoEx(pipe.SafePipeHandle, IntPtr.Zero);
        return false;
    }

    private static int ReadPart(Stream stream, byte[] buffer, int offset, int count, int remainingMs)
    {
        var pipe = stream as PipeStream;
        if (pipe == null)
            return stream.Read(buffer, offset, count);
        var operation = pipe.BeginRead(buffer, offset, count, null, null);
        using (operation.AsyncWaitHandle)
        {
            if (WaitForIo(pipe, operation, remainingMs)) return pipe.EndRead(operation);
            try { pipe.EndRead(operation); }
            catch (IOException) { }
            catch (OperationCanceledException) { }
            throw new TimeoutException("The local connection timed out.");
        }
    }

    private static bool ReadFully(Stream stream, byte[] buffer, Stopwatch timer, int timeoutMs)
    {
        int offset = 0;
        while (offset < buffer.Length)
        {
            int count = ReadPart(stream, buffer, offset, buffer.Length - offset,
                timeoutMs - (int)Math.Min(timer.ElapsedMilliseconds, Int32.MaxValue));
            if (count == 0)
            {
                if (offset == 0) return false;
                throw new EndOfStreamException("Incomplete message.");
            }
            offset += count;
        }
        return true;
    }

    private static Dictionary<string, object> ReadFrame(Stream stream, int timeoutMs)
    {
        var timer = Stopwatch.StartNew();
        var header = new byte[4];
        if (!ReadFully(stream, header, timer, timeoutMs)) return null;
        int size = BitConverter.ToInt32(header, 0); // Windows native messaging is little-endian.
        if (size <= 0 || size > MaxFrameBytes) throw new InvalidDataException("Invalid message size.");
        var body = new byte[size];
        if (!ReadFully(stream, body, timer, timeoutMs)) throw new EndOfStreamException("Incomplete message.");
        var message = Serializer().Deserialize<Dictionary<string, object>>(Utf8.GetString(body));
        if (message == null) throw new InvalidDataException("Expected a JSON object.");
        return message;
    }

    private static void WriteFrame(Stream stream, Dictionary<string, object> message)
    {
        string json = Serializer().Serialize(message);
        int size = Utf8.GetByteCount(json);
        if (size > MaxFrameBytes) throw new InvalidDataException("Message is too large.");
        var frame = new byte[4 + size];
        Buffer.BlockCopy(BitConverter.GetBytes(size), 0, frame, 0, 4);
        Utf8.GetBytes(json, 0, json.Length, frame, 4);
        var pipe = stream as PipeStream;
        if (pipe == null)
        {
            stream.Write(frame, 0, frame.Length);
            stream.Flush();
            return;
        }
        var operation = pipe.BeginWrite(frame, 0, frame.Length, null, null);
        using (operation.AsyncWaitHandle)
        {
            if (WaitForIo(pipe, operation, PipeIoMs))
                pipe.EndWrite(operation);
            else
            {
                try { pipe.EndWrite(operation); }
                catch (IOException) { }
                catch (OperationCanceledException) { }
                throw new TimeoutException("The local connection timed out.");
            }
        }
    }

    private sealed class BrowserSession
    {
        private readonly Stream output;
        private readonly object gate = new object();
        private volatile bool closed;
        private string pendingId;
        private Dictionary<string, object> reply;

        internal BrowserSession(Stream output) { this.output = output; }

        internal void Close()
        {
            lock (gate) { closed = true; Monitor.PulseAll(gate); }
        }

        internal void Receive(Dictionary<string, object> message)
        {
            lock (gate)
            {
                if (pendingId == null || reply != null || Field(message, "type") != "result" ||
                    Field(message, "id") != pendingId) return;
                object ok, data;
                if (message.TryGetValue("ok", out ok) && ok is bool && (bool)ok &&
                    message.TryGetValue("data", out data) && data is Dictionary<string, object>)
                    reply = new Dictionary<string, object> { { "ok", true }, { "data", data } };
                else
                    reply = Failure(Field(message, "error") ?? "Edge returned an invalid result.");
                Monitor.PulseAll(gate);
            }
        }

        private Dictionary<string, object> Forward(Dictionary<string, object> request)
        {
            string name = Field(request, "name");
            object args;
            if (String.IsNullOrWhiteSpace(name) || name.Length > 128 ||
                !request.TryGetValue("args", out args) || !(args is Dictionary<string, object>))
                return Failure("Expected an action name and an arguments object.");
            string id = Guid.NewGuid().ToString("N");
            lock (gate)
            {
                if (closed) return SharingEnded(name, "Sharing ended. " + NoShare);
                pendingId = id;
                reply = null;
            }
            try
            {
                WriteFrame(output, new Dictionary<string, object> {
                    { "type", "call" }, { "id", id }, { "name", name }, { "args", args }
                });
                lock (gate)
                {
                    var timer = Stopwatch.StartNew();
                    while (reply == null && !closed)
                    {
                        int left = BrowserReplyMs - (int)timer.ElapsedMilliseconds;
                        if (left <= 0) break;
                        Monitor.Wait(gate, left);
                    }
                    if (reply != null) return reply;
                    if (closed) return SharingEnded(name, "Sharing ended during this action. Check the page before retrying.");
                    return Failure("Edge did not confirm this action in time. Check the page before retrying.");
                }
            }
            finally { lock (gate) { pendingId = null; reply = null; } }
        }

        internal void Serve(NamedPipeServerStream pipe)
        {
            while (!closed)
            {
                try { pipe.WaitForConnection(); }
                catch (IOException) { return; }
                catch (InvalidOperationException) { return; }
                catch (OperationCanceledException) { return; }
                try
                {
                    if (closed) return;
                    var request = ReadFrame(pipe, PipeIoMs);
                    if (request != null)
                    {
                        WriteFrame(pipe, Forward(request));
                        // DisconnectNamedPipe drops unread bytes. Wait for the client's receipt.
                        ReadPart(pipe, new byte[1], 0, 1, PipeIoMs);
                    }
                }
                catch (Exception ex)
                {
                    // A malformed or disconnected client is confined to its own connection.
                    if (!IsConnectionError(ex)) throw;
                }
                finally
                {
                    try { pipe.Disconnect(); }
                    catch (IOException) { }
                    catch (InvalidOperationException) { }
                }
            }
        }
    }

    public static int Run()
    {
        using (var input = Console.OpenStandardInput())
        using (var output = Console.OpenStandardOutput())
        {
            NamedPipeServerStream pipe;
            try { pipe = OpenServer(); }
            catch (Exception ex)
            {
                if (!(ex is IOException || ex is UnauthorizedAccessException)) throw;
                WriteFrame(output, new Dictionary<string, object> {
                    { "type", "error" }, { "message", "The local bridge is unavailable. If another Edge window is sharing a tab, stop sharing there first." }
                });
                return 1;
            }
            using (pipe)
            {
                var session = new BrowserSession(output);
                var worker = new Thread(delegate() { session.Serve(pipe); }) { IsBackground = true };
                WriteFrame(output, new Dictionary<string, object> { { "type", "ready" } });
                worker.Start();
                try
                {
                    Dictionary<string, object> message;
                    while ((message = ReadFrame(input, 0)) != null) session.Receive(message);
                    return 0;
                }
                catch (Exception ex)
                {
                    if (!IsConnectionError(ex)) throw;
                    return 1;
                }
                finally
                {
                    session.Close();
                    if (!worker.Join(150))
                    {
                        CancelIoEx(pipe.SafePipeHandle, IntPtr.Zero);
                        pipe.Dispose();
                        worker.Join(250);
                    }
                }
            }
        }
    }

    public static Dictionary<string, object> Call(string name, Dictionary<string, object> args)
    {
        SecurityIdentifier user = CurrentUser();
        string pipeName = PipeName(user);
        using (var pipe = new NamedPipeClientStream(".", pipeName, PipeAccessRights.ReadWrite | PipeAccessRights.ReadPermissions,
            PipeOptions.Asynchronous, TokenImpersonationLevel.Identification, HandleInheritability.None))
        {
            try
            {
                if (!ConnectWhileShared(pipe, pipeName))
                    return SharingEnded(name, NoShare);
                if (!user.Equals(pipe.GetAccessControl().GetOwner(typeof(SecurityIdentifier))))
                    return Failure("The local bridge does not belong to this Windows account.");
                WriteFrame(pipe, new Dictionary<string, object> { { "name", name }, { "args", args } });
                var result = ReadFrame(pipe, BrowserReplyMs + PipeIoMs * 2);
                if (result == null) return SharingEnded(name, "Sharing ended before a result arrived. Check the page before retrying.");
                try { pipe.WriteByte(1); }
                catch (IOException) { } // The complete reply is already local.
                return result;
            }
            catch (TimeoutException) { return Failure("The shared page is busy or disconnected. Check its state in Edge."); }
            catch (Exception ex)
            {
                if (!IsConnectionError(ex)) throw;
                // Windows can report the last handle closing as a broken/disconnected
                // pipe instead of EOF. Page actions never get replayed after a disconnect.
                int code = ex.HResult & 0xffff;
                if (ex is EndOfStreamException || (ex is IOException && (code == 109 || code == 232 || code == 233)))
                    return SharingEnded(name, "Sharing ended before a result arrived. Check the page before retrying.");
                return Failure("The local bridge could not complete this action. Check the sharing status in Edge.");
            }
        }
    }
}
