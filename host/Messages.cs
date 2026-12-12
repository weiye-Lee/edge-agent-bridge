using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Web.Script.Serialization;

internal static class Messages
{
    private static readonly Dictionary<string, Dictionary<string, object>> Catalog = Load();

    private static Dictionary<string, Dictionary<string, object>> Load()
    {
        string language = Environment.GetEnvironmentVariable("EDGE_AGENT_LANGUAGE");
        if (String.IsNullOrWhiteSpace(language)) language = CultureInfo.CurrentUICulture.Name;
        var tags = language.Trim().ToLowerInvariant().Replace('_', '-').Split('-');
        string locale = "en";
        if (tags[0] == "zh")
        {
            bool traditional = !tags.Contains("hans") &&
                tags.Any(tag => tag == "hant" || tag == "tw" || tag == "hk" || tag == "mo" || tag == "cht");
            locale = traditional ? "zh_TW" : "zh_CN";
        }
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("locale." + locale + ".json"))
        using (var reader = new StreamReader(stream))
            return new JavaScriptSerializer().Deserialize<Dictionary<string, Dictionary<string, object>>>(reader.ReadToEnd());
    }

    internal static string Get(string key, params object[] values)
    {
        string value = (string)Catalog[key]["message"];
        return values.Length == 0 ? value : String.Format(CultureInfo.CurrentCulture, value, values);
    }
}
