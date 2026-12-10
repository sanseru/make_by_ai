using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Text.RegularExpressions;
using YamlDotNet.Serialization;

namespace OpcClassic.Common.Tags
{
    /// <summary>
    /// Loads the shared tag configuration (emulators/common/tags.yaml) and offers lookup and
    /// hierarchical browsing. Item IDs are the tag names; dots separate branches.
    /// </summary>
    public sealed class TagDatabase
    {
        public const char Separator = '.';

        private readonly Dictionary<string, Tag> _byName = new Dictionary<string, Tag>(StringComparer.OrdinalIgnoreCase);
        private readonly List<Tag> _tags = new List<Tag>();
        private readonly HashSet<string> _branches = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        public int UpdateMs { get; private set; } = 1000;
        public double HdaRawIntervalSeconds { get; private set; } = 10;
        public string Source { get; private set; }
        public IReadOnlyList<Tag> Tags => _tags;

        public Tag Find(string itemId)
        {
            if (string.IsNullOrEmpty(itemId)) return null;
            _byName.TryGetValue(itemId.Trim(), out var t);
            return t;
        }

        public bool IsBranch(string path) => string.IsNullOrEmpty(path) || _branches.Contains(path);

        /// <summary>Immediate child branch names under a branch path ("" = root).</summary>
        public IEnumerable<string> ChildBranches(string path)
        {
            var prefix = string.IsNullOrEmpty(path) ? "" : path + Separator;
            return _branches.Where(b => b.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                                        && b.Length > prefix.Length && b.IndexOf(Separator, prefix.Length) < 0)
                .Select(b => b.Substring(prefix.Length))
                .OrderBy(s => s, StringComparer.OrdinalIgnoreCase);
        }

        /// <summary>Tags directly under a branch path.</summary>
        public IEnumerable<Tag> ChildLeaves(string path)
        {
            var prefix = string.IsNullOrEmpty(path) ? "" : path + Separator;
            return _tags.Where(t => t.Name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)
                                    && t.Name.IndexOf(Separator, prefix.Length) < 0)
                .OrderBy(t => t.Name, StringComparer.OrdinalIgnoreCase);
        }

        /// <summary>All tags at or below a branch path.</summary>
        public IEnumerable<Tag> Descendants(string path)
        {
            if (string.IsNullOrEmpty(path)) return _tags;
            var prefix = path + Separator;
            return _tags.Where(t => t.Name.StartsWith(prefix, StringComparison.OrdinalIgnoreCase));
        }

        public static string Combine(string path, string name) => string.IsNullOrEmpty(path) ? name : path + Separator + name;

        public static string Parent(string path)
        {
            if (string.IsNullOrEmpty(path)) return null;
            var i = path.LastIndexOf(Separator);
            return i < 0 ? "" : path.Substring(0, i);
        }

        public static string LeafName(string name)
        {
            var i = name.LastIndexOf(Separator);
            return i < 0 ? name : name.Substring(i + 1);
        }

        /// <summary>OPC wildcard match: * any, ? one char, # digit, [list] char set.</summary>
        public static bool MatchFilter(string name, string filter)
        {
            if (string.IsNullOrEmpty(filter) || filter == "*") return true;
            var rx = "^" + Regex.Escape(filter).Replace(@"\*", ".*").Replace(@"\?", ".").Replace("#", "[0-9]")
                .Replace(@"\[", "[").Replace(@"\]", "]") + "$";
            try { return Regex.IsMatch(name, rx, RegexOptions.IgnoreCase); }
            catch (ArgumentException) { return false; }
        }

        // ------------------------------------------------------------------ loading

        /// <summary>
        /// Finds the configuration: explicit path, then tags.yaml next to the executable, then
        /// emulators/common/tags.yaml searched upwards from the executable, then the built-in default.
        /// </summary>
        public static TagDatabase Load(string explicitPath = null)
        {
            if (!string.IsNullOrEmpty(explicitPath))
                return FromYaml(File.ReadAllText(explicitPath), Path.GetFullPath(explicitPath));

            var baseDir = AppDomain.CurrentDomain.BaseDirectory;
            var local = Path.Combine(baseDir, "tags.yaml");
            if (File.Exists(local)) return FromYaml(File.ReadAllText(local), local);

            var dir = new DirectoryInfo(baseDir);
            for (var i = 0; i < 8 && dir != null; i++, dir = dir.Parent)
            {
                foreach (var candidate in new[] { Path.Combine(dir.FullName, "common", "tags.yaml"),
                                                  Path.Combine(dir.FullName, "emulators", "common", "tags.yaml") })
                    if (File.Exists(candidate)) return FromYaml(File.ReadAllText(candidate), candidate);
            }

            using (var s = Assembly.GetExecutingAssembly().GetManifestResourceStream("OpcClassic.Common.default-tags.yaml"))
            using (var r = new StreamReader(s))
                return FromYaml(r.ReadToEnd(), "(built-in default)");
        }

        public static TagDatabase FromYaml(string yaml, string source = "(inline)")
        {
            var root = new DeserializerBuilder().Build().Deserialize<object>(yaml ?? "") as IDictionary<object, object>
                       ?? new Dictionary<object, object>();
            var db = new TagDatabase { Source = source };

            if (Get(root, "settings") is IDictionary<object, object> settings)
            {
                var ms = Num(Get(settings, "update_ms"));
                if (ms.HasValue && ms.Value >= 10) db.UpdateMs = (int)ms.Value;
                var hda = Num(Get(settings, "hda_raw_interval_s"));
                if (hda.HasValue && hda.Value > 0) db.HdaRawIntervalSeconds = hda.Value;
            }

            if (Get(root, "tags") is IList<object> list)
            {
                foreach (var entry in list.OfType<IDictionary<object, object>>())
                {
                    var name = Str(Get(entry, "name"));
                    if (string.IsNullOrWhiteSpace(name)) continue;
                    name = name.Trim();
                    if (db._byName.ContainsKey(name)) continue;

                    var tag = new Tag
                    {
                        Name = name,
                        Type = ParseType(Str(Get(entry, "type"))),
                        Writable = Bool(Get(entry, "writable")),
                        Unit = Str(Get(entry, "unit")),
                        Description = Str(Get(entry, "description")),
                    };
                    var initial = Get(entry, "initial");
                    if (initial != null) tag.Initial = SafeCoerce(tag, initial);

                    if (Get(entry, "sim") is IDictionary<object, object> sim)
                    {
                        tag.Kind = ParseKind(Str(Get(sim, "kind")));
                        tag.Min = Num(Get(sim, "min"));
                        tag.Max = Num(Get(sim, "max"));
                        tag.Step = Num(Get(sim, "step"));
                        var period = Num(Get(sim, "period"));
                        if (period.HasValue && period.Value > 0) { tag.Period = period.Value; tag.PeriodExplicit = true; }
                        else if (tag.Kind == SimKind.Counter) tag.Period = 1;
                    }
                    if (tag.Initial == null) tag.Initial = tag.DefaultValue() is double ? SafeCoerce(tag, 0) : tag.DefaultValue();
                    db.Add(tag);
                }
            }
            return db;
        }

        public void Add(Tag tag)
        {
            tag.Index = _tags.Count;
            _tags.Add(tag);
            _byName[tag.Name] = tag;
            var p = Parent(tag.Name);
            while (!string.IsNullOrEmpty(p))
            {
                _branches.Add(p);
                p = Parent(p);
            }
        }

        private static object SafeCoerce(Tag tag, object v)
        {
            try { return tag.Coerce(v); }
            catch { return tag.DefaultValue(); }
        }

        private static object Get(IDictionary<object, object> d, string key)
        {
            foreach (var kv in d)
                if (string.Equals(kv.Key?.ToString(), key, StringComparison.OrdinalIgnoreCase)) return kv.Value;
            return null;
        }

        private static string Str(object o) => o?.ToString();

        private static double? Num(object o)
        {
            if (o == null) return null;
            return double.TryParse(o.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out var d) ? d : (double?)null;
        }

        private static bool Bool(object o)
        {
            var s = o?.ToString()?.Trim().ToLowerInvariant();
            return s == "true" || s == "yes" || s == "1" || s == "on";
        }

        public static TagType ParseType(string s)
        {
            switch ((s ?? "").Trim().ToLowerInvariant())
            {
                case "bool": case "boolean": case "bit": return TagType.Bool;
                case "int16": case "short": case "word_signed": return TagType.Int16;
                case "uint16": case "word": case "ushort": return TagType.UInt16;
                case "int32": case "int": case "dint": return TagType.Int32;
                case "uint32": case "dword": case "uint": return TagType.UInt32;
                case "float": case "real": case "float32": case "single": return TagType.Float;
                case "string": case "str": return TagType.String;
                default: return TagType.Double;
            }
        }

        public static SimKind ParseKind(string s)
        {
            switch ((s ?? "").Trim().ToLowerInvariant())
            {
                case "sine": case "sin": case "sinus": return SimKind.Sine;
                case "ramp": case "sawtooth": return SimKind.Ramp;
                case "random": case "rand": return SimKind.Random;
                case "square": case "toggle": return SimKind.Square;
                case "counter": case "count": return SimKind.Counter;
                default: return SimKind.Constant;
            }
        }
    }
}
