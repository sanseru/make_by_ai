using System;
using System.Collections.Generic;
using System.Linq;
using OpcClassic.Common.ComServer;
using OpcClassic.Common.Interop;

namespace OpcHdaEmulator
{
    public static class Program
    {
        public static readonly ServerInfo Info = new ServerInfo
        {
            Clsid = new Guid("B8E2F4D1-7C3A-4E59-A1D6-5F2C8B9E0A73"),
            ProgId = "OTEmulator.OpcHda.1",
            VersionIndependentProgId = "OTEmulator.OpcHda",
            Description = "OT Emulator OPC HDA Server",
            VendorInfo = "make_by_ai OT Emulator - OPC HDA 1.20 simulation historian",
        };

        static Program()
        {
            Info.Categories.Add(new KeyValuePair<Guid, string>(OpcCategories.Hda10, "OPC History Data Access Servers Version 1.0"));
        }

        [MTAThread]
        public static int Main(string[] args)
        {
            return ComServerHost.Run(args, new ComServerHost.Options
            {
                Info = Info,
                CreateServer = db => new HdaServer(db),
                BroadcastShutdown = reason =>
                {
                    foreach (var s in ServerLifetime.Live<HdaServer>()) s.SendShutdown(reason);
                },
                Status = () =>
                {
                    var servers = ServerLifetime.Live<HdaServer>().ToList();
                    return $"Clients: {servers.Count}, item handles: {servers.Sum(s => s.HandleCount)}, reads: {HdaServer.ReadCount}";
                },
            });
        }
    }
}
