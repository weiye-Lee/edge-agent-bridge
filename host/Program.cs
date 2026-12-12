using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text;
using System.Web.Script.Serialization;
using Microsoft.Win32;

internal static class Program
{
    private const string ExtensionId = "dddaafjdioolfkkeokjapcnkaffllmac";
    private const string HostName = "local.edge_agent_bridge";
    private const string CurrentVersion = "1.2.0";
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer();
    private static readonly string[] Protocols = { "2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05" };
    private static readonly Dictionary<string, object>[] Specs = LoadTools();

    private static Dictionary<string, object>[] LoadTools()
    {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("tools.json"))
        using (var reader = new StreamReader(stream))
        {
            var tools = Json.Deserialize<Dictionary<string, object>[]>(reader.ReadToEnd());
            foreach (var tool in tools)
                tool["description"] = Messages.Get("tool_" + (string)tool["name"]);
            return tools;
        }
    }

    private static Dictionary<string, object> ObjectAt(Dictionary<string, object> obj, string field)
    {
        object value;
        return obj != null && obj.TryGetValue(field, out value) ? value as Dictionary<string, object> : null;
    }

    private static string StringAt(Dictionary<string, object> obj, string field)
    {
        object value;
        return obj != null && obj.TryGetValue(field, out value) ? value as string : null;
    }

    private static Dictionary<string, object> Call(string name, Dictionary<string, object> args)
    {
        var spec = Specs.FirstOrDefault(item => StringAt(item, "name") == name);
        if (spec == null) throw new ArgumentException(Messages.Get("unknownTool"));
        var schema = ObjectAt(spec, "inputSchema");
        var props = ObjectAt(schema, "properties");
        if (args.Keys.Any(key => !props.ContainsKey(key)) ||
            (schema.ContainsKey("required") && ((System.Collections.IEnumerable)schema["required"])
                .Cast<string>().Any(key => !args.ContainsKey(key))))
            throw new ArgumentException(Messages.Get("invalidArgs"));
        foreach (var argument in args)
        {
            string value = argument.Value as string;
            var desc = (Dictionary<string, object>)props[argument.Key];
            if (value == null || (desc.ContainsKey("minLength") && value.Length < Convert.ToInt32(desc["minLength"])) ||
                (desc.ContainsKey("maxLength") && value.Length > Convert.ToInt32(desc["maxLength"])))
                throw new ArgumentException(Messages.Get("invalidValue", argument.Key));
            if (desc.ContainsKey("enum") && !((System.Collections.IEnumerable)desc["enum"]).Cast<object>().Any(option => Equals(option, value)))
                throw new ArgumentException(Messages.Get("unsupportedValue", argument.Key));
        }
        return NativeBridge.Call(name, args);
    }

    private static void Write(object value) { Console.WriteLine(Json.Serialize(value)); }

    private static void Error(object id, int code, string message)
    {
        Write(new { jsonrpc = "2.0", id, error = new { code, message } });
    }

    private static int Mcp()
    {
        bool initialized = false;
        string line;
        while ((line = Console.ReadLine()) != null)
        {
            if (String.IsNullOrWhiteSpace(line)) continue;
            Dictionary<string, object> request;
            try { request = Json.DeserializeObject(line) as Dictionary<string, object>; }
            catch (Exception) { Error(null, -32700, Messages.Get("invalidJson")); continue; }
            string method = StringAt(request, "method");
            if (StringAt(request, "jsonrpc") != "2.0" || method == null) { Error(null, -32600, Messages.Get("invalidRequest")); continue; }
            object id;
            if (!request.TryGetValue("id", out id)) continue;
            var parameters = ObjectAt(request, "params");
            object result;
            try
            {
                if (method == "initialize")
                {
                    string desired = StringAt(parameters, "protocolVersion");
                    result = new {
                        protocolVersion = Protocols.Contains(desired) ? desired : Protocols[0],
                        capabilities = new { tools = new { listChanged = false } },
                        serverInfo = new { name = "edge-agent-bridge", version = CurrentVersion },
                        instructions = Messages.Get("mcpInstructions")
                    };
                    initialized = true;
                }
                else if (method == "ping") result = new Dictionary<string, object>();
                else if (!initialized) { Error(id, -32600, Messages.Get("initializeFirst")); continue; }
                else if (method == "tools/list") result = new { tools = Specs };
                else if (method == "tools/call")
                {
                    var args = ObjectAt(parameters, "arguments");
                    if (args == null && parameters != null && parameters.ContainsKey("arguments"))
                        throw new ArgumentException(Messages.Get("argsObject"));
                    var reply = Call(StringAt(parameters, "name"), args ?? new Dictionary<string, object>());
                    bool ok = Equals(reply["ok"], true);
                    result = new {
                        content = new[] { new { type = "text", text = ok ? Json.Serialize(reply["data"]) : StringAt(reply, "error") } },
                        isError = !ok
                    };
                }
                else { Error(id, -32601, Messages.Get("unknownMethod")); continue; }
                Write(new { jsonrpc = "2.0", id, result });
            }
            catch (ArgumentException ex) { Error(id, -32602, ex.Message); }
            catch (Exception ex) { Error(id, -32603, ex.Message); }
        }
        return 0;
    }

    private static void Save(string path, object value)
    {
        File.WriteAllText(path, Json.Serialize(value) + Environment.NewLine, new UTF8Encoding(false));
    }

    private static int Setup()
    {
        var exe = Assembly.GetExecutingAssembly().Location;
        var folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "EdgeAgentBridge");
        Directory.CreateDirectory(folder);
        string host = Path.Combine(folder, "native-host.json");
        Save(host, new {
            name = HostName, description = "Edge Agent Bridge", path = exe, type = "stdio",
            allowed_origins = new[] { "chrome-extension://" + ExtensionId + "/" }
        });
        using (var user = RegistryKey.OpenBaseKey(RegistryHive.CurrentUser, RegistryView.Registry32))
        using (var key = user.CreateSubKey(@"Software\Microsoft\Edge\NativeMessagingHosts\" + HostName))
            key.SetValue("", host, RegistryValueKind.String);
        var servers = new Dictionary<string, object> { { "edge-browser", new { command = exe, args = new[] { "mcp" } } } };
        string config = Path.Combine(folder, "mcp-config.json");
        Save(config, new { mcpServers = servers });
        Console.WriteLine(Messages.Get("registered"));
        Console.WriteLine(Messages.Get("loadDirectory", Path.Combine(Path.GetDirectoryName(exe), "extension")));
        Console.WriteLine(Messages.Get("configPath", config));
        return 0;
    }

    public static int Main(string[] args)
    {
        try
        {
            if (args.Length > 0 && args[0] == "chrome-extension://" + ExtensionId + "/") return NativeBridge.Run();
            Console.OutputEncoding = new UTF8Encoding(false);
            if (Console.IsInputRedirected) Console.InputEncoding = new UTF8Encoding(false);
            if (args.Length == 1 && args[0] == "mcp") return Mcp();
            if (args.Length == 1 && args[0] == "setup") return Setup();
            if (args.Length == 1 && args[0] == "tools") { Write(Specs); return 0; }
            if (args.Length > 0 && args[0].StartsWith("edge_", StringComparison.Ordinal))
            {
                if (args.Length > 2) throw new ArgumentException(Messages.Get("passJson"));
                string input = args.Length == 1 ? "{}" : args[1] == "--stdin" ? Console.In.ReadToEnd() : args[1];
                var data = Json.DeserializeObject(input) as Dictionary<string, object>;
                if (data == null) throw new ArgumentException(Messages.Get("expectedObject"));
                var reply = Call(args[0], data);
                Write(reply);
                return Equals(reply["ok"], true) ? 0 : 1;
            }
            Console.WriteLine("EdgeAgent.exe setup | mcp | tools | edge_<tool> [JSON or --stdin]");
            return args.Length == 0 ? 0 : 2;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine(ex.Message);
            return 2;
        }
    }
}
