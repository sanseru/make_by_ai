using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

namespace OpcClassic.Common.Interop
{
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class EnumString : IEnumStringRaw
    {
        private readonly string[] _items;
        private int _pos;

        public EnumString(IEnumerable<string> items) { _items = new List<string>(items).ToArray(); }
        public int Count => _items.Length;

        public int Next(int celt, IntPtr rgelt, IntPtr pceltFetched)
        {
            if (celt < 0 || rgelt == IntPtr.Zero) return HR.E_INVALIDARG;
            var n = 0;
            while (n < celt && _pos < _items.Length)
            {
                Marshal.WriteIntPtr(rgelt, n * IntPtr.Size, ComMem.AllocString(_items[_pos]));
                n++; _pos++;
            }
            if (pceltFetched != IntPtr.Zero) Marshal.WriteInt32(pceltFetched, n);
            return n == celt ? HR.S_OK : HR.S_FALSE;
        }

        public int Skip(int celt)
        {
            _pos = Math.Min(_items.Length, _pos + Math.Max(celt, 0));
            return _pos < _items.Length ? HR.S_OK : HR.S_FALSE;
        }

        public int Reset() { _pos = 0; return HR.S_OK; }

        public int Clone(out IntPtr ppenum)
        {
            var clone = new EnumString(_items) { _pos = _pos };
            var iid = typeof(IEnumStringRaw).GUID;
            return ComMem.QueryInterface(clone, ref iid, out ppenum);
        }

        /// <summary>Returns the enumerator as an AddRef'd IEnumString pointer.</summary>
        public static IntPtr Create(IEnumerable<string> items, out int count)
        {
            var e = new EnumString(items);
            count = e.Count;
            var iid = typeof(IEnumStringRaw).GUID;
            ComMem.QueryInterface(e, ref iid, out var p);
            return p;
        }
    }

    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class EnumUnknown : IEnumUnknownRaw
    {
        private readonly object[] _items;
        private int _pos;

        public EnumUnknown(IEnumerable<object> items) { _items = new List<object>(items).ToArray(); }
        public int Count => _items.Length;

        public int Next(int celt, IntPtr rgelt, IntPtr pceltFetched)
        {
            if (celt < 0 || rgelt == IntPtr.Zero) return HR.E_INVALIDARG;
            var n = 0;
            while (n < celt && _pos < _items.Length)
            {
                Marshal.WriteIntPtr(rgelt, n * IntPtr.Size, Marshal.GetIUnknownForObject(_items[_pos]));
                n++; _pos++;
            }
            if (pceltFetched != IntPtr.Zero) Marshal.WriteInt32(pceltFetched, n);
            return n == celt ? HR.S_OK : HR.S_FALSE;
        }

        public int Skip(int celt)
        {
            _pos = Math.Min(_items.Length, _pos + Math.Max(celt, 0));
            return _pos < _items.Length ? HR.S_OK : HR.S_FALSE;
        }

        public int Reset() { _pos = 0; return HR.S_OK; }

        public int Clone(out IntPtr ppenum)
        {
            var clone = new EnumUnknown(_items) { _pos = _pos };
            var iid = typeof(IEnumUnknownRaw).GUID;
            return ComMem.QueryInterface(clone, ref iid, out ppenum);
        }
    }
}
