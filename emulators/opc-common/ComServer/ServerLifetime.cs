using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading;

namespace OpcClassic.Common.ComServer
{
    /// <summary>
    /// Tracks live server objects (weakly) so a COM-launched server (-Embedding) can exit after its
    /// last client has released everything.
    /// </summary>
    public static class ServerLifetime
    {
        private static readonly List<WeakReference> Objects = new List<WeakReference>();
        private static int _locks;

        public static void Track(object o)
        {
            lock (Objects) Objects.Add(new WeakReference(o));
        }

        public static void Lock(bool on) => Interlocked.Add(ref _locks, on ? 1 : -1);

        public static int LiveObjects<T>()
        {
            lock (Objects)
            {
                Objects.RemoveAll(w => !w.IsAlive);
                return Objects.Count(w => w.Target is T);
            }
        }

        public static int LiveCount
        {
            get
            {
                lock (Objects)
                {
                    Objects.RemoveAll(w => !w.IsAlive);
                    return Objects.Count;
                }
            }
        }

        public static bool Locked => Volatile.Read(ref _locks) > 0;

        public static IEnumerable<T> Live<T>() where T : class
        {
            lock (Objects) return Objects.Select(w => w.Target as T).Where(t => t != null).ToList();
        }
    }
}
