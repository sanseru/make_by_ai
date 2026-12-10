using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using OpcClassic.Common.Interop;
using OpcClassic.Common.Tags;

namespace OpcHdaEmulator
{
    /// <summary>IOPCHDA_Browser over the tag hierarchy, with optional attribute filters from CreateBrowse.</summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class HdaBrowser : IOPCHDA_Browser
    {
        private readonly TagDatabase _db;
        private readonly List<Func<Tag, bool>> _filters;
        private string _position = "";

        public HdaBrowser(TagDatabase db, List<Func<Tag, bool>> filters)
        {
            _db = db;
            _filters = filters ?? new List<Func<Tag, bool>>();
        }

        private bool Accept(Tag t) => _filters.All(f => f(t));

        public int GetEnum(int dwBrowseType, out IntPtr ppIEnumString)
        {
            ppIEnumString = IntPtr.Zero;
            IEnumerable<string> names;
            switch (dwBrowseType)
            {
                case OpcConst.OPCHDA_BRANCH:
                    names = _db.ChildBranches(_position).Where(b => _db.Descendants(TagDatabase.Combine(_position, b)).Any(Accept));
                    break;
                case OpcConst.OPCHDA_LEAF:
                    names = _db.ChildLeaves(_position).Where(Accept).Select(t => TagDatabase.LeafName(t.Name));
                    break;
                case OpcConst.OPCHDA_FLAT:
                    names = _db.Descendants(_position).Where(Accept).Select(t => t.Name);
                    break;
                case OpcConst.OPCHDA_ITEMS:
                    names = _db.Tags.Where(Accept).Select(t => t.Name);
                    break;
                default:
                    return HR.E_INVALIDARG;
            }
            ppIEnumString = EnumString.Create(names.ToList(), out var count);
            return count == 0 ? HR.S_FALSE : HR.S_OK;
        }

        public int ChangeBrowsePosition(int dwBrowseDirection, string szString)
        {
            switch (dwBrowseDirection)
            {
                case OpcConst.OPCHDA_BROWSE_UP:
                    if (string.IsNullOrEmpty(_position)) return HR.E_FAIL;
                    _position = TagDatabase.Parent(_position);
                    return HR.S_OK;
                case OpcConst.OPCHDA_BROWSE_DOWN:
                {
                    if (string.IsNullOrEmpty(szString)) return HR.E_INVALIDARG;
                    var target = TagDatabase.Combine(_position, szString);
                    if (!_db.IsBranch(target)) return HR.E_INVALIDARG;
                    _position = target;
                    return HR.S_OK;
                }
                case OpcConst.OPCHDA_BROWSE_DIRECT:
                {
                    var target = szString ?? "";
                    if (target.Length > 0 && !_db.IsBranch(target))
                    {
                        if (_db.Find(target) == null) return HR.E_INVALIDARG;
                        target = TagDatabase.Parent(target);
                    }
                    _position = target;
                    return HR.S_OK;
                }
                default:
                    return HR.E_INVALIDARG;
            }
        }

        public int GetItemID(string szNode, out IntPtr pszItemID)
        {
            pszItemID = IntPtr.Zero;
            if (string.IsNullOrEmpty(szNode)) return HR.E_INVALIDARG;
            var full = TagDatabase.Combine(_position, szNode);
            if (_db.Find(full) == null && !_db.IsBranch(full))
            {
                if (_db.Find(szNode) == null) return HR.E_INVALIDARG;
                full = szNode;
            }
            pszItemID = ComMem.AllocString(full);
            return HR.S_OK;
        }

        public int GetBranchPosition(out IntPtr pszBranchPos)
        {
            pszBranchPos = ComMem.AllocString(_position);
            return HR.S_OK;
        }
    }
}
