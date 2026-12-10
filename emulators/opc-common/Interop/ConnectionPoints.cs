using System;
using System.Collections.Generic;
using System.Linq;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

namespace OpcClassic.Common.Interop
{
    /// <summary>
    /// A connection point for one outgoing interface (IOPCShutdown, IOPCDataCallback).
    /// Non-generic on purpose: generic classes cannot be exposed through a COM callable wrapper.
    /// </summary>
    [ComVisible(true), ClassInterface(ClassInterfaceType.None)]
    public sealed class ConnectionPoint : IConnectionPoint
    {
        private readonly Type _type;
        private readonly IConnectionPointContainer _container;
        private readonly int _maxConnections;
        private readonly Dictionary<int, object> _sinks = new Dictionary<int, object>();
        private int _nextCookie = 1;

        public ConnectionPoint(Type sinkInterface, IConnectionPointContainer container, int maxConnections = int.MaxValue)
        {
            _type = sinkInterface;
            _container = container;
            _maxConnections = maxConnections;
        }

        public Guid Iid => _type.GUID;

        public event Action Changed;

        public void GetConnectionInterface(out Guid pIID) { pIID = _type.GUID; }

        public void GetConnectionPointContainer(out IConnectionPointContainer ppCPC) { ppCPC = _container; }

        public void Advise(object pUnkSink, out int pdwCookie)
        {
            if (pUnkSink == null) throw new COMException("Null sink", HR.E_POINTER);
            object sink;
            try { sink = Supports(pUnkSink, _type.GUID) ? pUnkSink : null; }
            catch { sink = null; }
            if (sink == null) throw new COMException("Sink does not implement " + _type.Name, HR.CONNECT_E_CANNOTCONNECT);
            lock (_sinks)
            {
                if (_sinks.Count >= _maxConnections) throw new COMException("Advise limit reached", HR.CONNECT_E_ADVISELIMIT);
                pdwCookie = _nextCookie++;
                _sinks[pdwCookie] = sink;
            }
            Changed?.Invoke();
        }

        public void Unadvise(int dwCookie)
        {
            object sink;
            lock (_sinks)
            {
                if (!_sinks.TryGetValue(dwCookie, out sink)) throw new COMException("Unknown cookie", HR.CONNECT_E_NOCONNECTION);
                _sinks.Remove(dwCookie);
            }
            ReleaseSink(sink);
            Changed?.Invoke();
        }

        public void EnumConnections(out IEnumConnections ppEnum)
        {
            throw new COMException("Not implemented", HR.E_NOTIMPL);
        }

        public object[] Sinks
        {
            get { lock (_sinks) return _sinks.Values.ToArray(); }
        }

        public bool HasSinks
        {
            get { lock (_sinks) return _sinks.Count > 0; }
        }

        /// <summary>Drops a sink whose client has gone away (RPC failures).</summary>
        public void Drop(object sink)
        {
            lock (_sinks)
            {
                foreach (var kv in _sinks.Where(kv => ReferenceEquals(kv.Value, sink)).ToList()) _sinks.Remove(kv.Key);
            }
            ReleaseSink(sink);
            Changed?.Invoke();
        }

        public void Clear()
        {
            object[] all;
            lock (_sinks) { all = _sinks.Values.ToArray(); _sinks.Clear(); }
            foreach (var s in all) ReleaseSink(s);
        }

        /// <summary>QueryInterface check that also works for RCWs (System.__ComObject).</summary>
        private static bool Supports(object obj, Guid iid)
        {
            var unk = Marshal.GetIUnknownForObject(obj);
            try
            {
                if (Marshal.QueryInterface(unk, ref iid, out var p) < 0 || p == IntPtr.Zero) return false;
                Marshal.Release(p);
                return true;
            }
            finally { Marshal.Release(unk); }
        }

        private static void ReleaseSink(object sink)
        {
            try { if (sink != null && Marshal.IsComObject(sink)) Marshal.ReleaseComObject(sink); }
            catch { /* ignored */ }
        }
    }

    /// <summary>Helper implementing FindConnectionPoint over a set of connection points.</summary>
    public sealed class ConnectionPointSet
    {
        private readonly List<IConnectionPoint> _points = new List<IConnectionPoint>();

        public void Add(IConnectionPoint cp) => _points.Add(cp);

        public void Find(ref Guid riid, out IConnectionPoint ppCP)
        {
            foreach (var cp in _points)
            {
                cp.GetConnectionInterface(out var iid);
                if (iid == riid) { ppCP = cp; return; }
            }
            throw new COMException("No such connection point", HR.CONNECT_E_NOCONNECTION);
        }

        public void Enum(out IEnumConnectionPoints ppEnum)
        {
            throw new COMException("Not implemented", HR.E_NOTIMPL);
        }
    }

    /// <summary>True when an HRESULT/exception means the client process or connection has gone.</summary>
    public static class RpcErrors
    {
        public static bool IsDisconnected(Exception ex)
        {
            var hr = ex is COMException ce ? ce.ErrorCode : Marshal.GetHRForException(ex);
            return IsDisconnected(hr) || ex is InvalidComObjectException;
        }

        public static bool IsDisconnected(int hr)
        {
            switch (unchecked((uint)hr))
            {
                case 0x80010108: // RPC_E_DISCONNECTED
                case 0x800706BA: // RPC_S_SERVER_UNAVAILABLE
                case 0x800706BE: // RPC_S_CALL_FAILED
                case 0x800706BF: // RPC_S_CALL_FAILED_DNE
                case 0x80010114: // RPC_E_INVALID_OBJECT
                case 0x80070005: // E_ACCESSDENIED (callback blocked by DCOM security)
                    return true;
                default:
                    return false;
            }
        }
    }
}
