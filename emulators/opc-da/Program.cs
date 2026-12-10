using System;
using System.Collections.Generic;
using System.Linq;
using OpcClassic.Common.ComServer;
using OpcClassic.Common.Interop;

namespace OpcDaEmulator
{
    public static class Program
    {
        public static readonly ServerInfo Info = new ServerInfo
        {
            Clsid = new Guid("6F3C1B7A-2D4E-4C8B-9E51-0A7D3E2B9C41"),
            ProgId = "OTEmulator.OpcDa.1",
            VersionIndependentProgId = "OTEmulator.OpcDa",
            Description = "OT Emulator OPC DA Server",
            VendorInfo = "make_by_ai OT Emulator - OPC DA 2.05a simulation server",
        };

        static Program()
        {
            Info.Categories.Add(new KeyValuePair<Guid, string>(OpcCategories.Da10, "OPC Data Access Servers Version 1.0"));
            Info.Categories.Add(new KeyValuePair<Guid, string>(OpcCategories.Da20, "OPC Data Access Servers Version 2.0"));
        }

        [MTAThread]
        public static int Main(string[] args)
        {
            return ComServerHost.Run(args, new ComServerHost.Options
            {
                Info = Info,
                CreateServer = db => new DaServer(db),
                BroadcastShutdown = reason =>
                {
                    foreach (var s in ServerLifetime.Live<DaServer>()) s.SendShutdown(reason);
                },
                Status = () =>
                {
                    var servers = ServerLifetime.Live<DaServer>().ToList();
                    return $"Clients: {servers.Count}, groups: {servers.Sum(s => s.GroupCount)}, items: {servers.Sum(s => s.ItemCount)}";
                },
            });
        }
    }
}
