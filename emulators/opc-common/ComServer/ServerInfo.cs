using System;
using System.Collections.Generic;

namespace OpcClassic.Common.ComServer
{
    public sealed class ServerInfo
    {
        public Guid Clsid { get; set; }
        public string ProgId { get; set; }
        public string VersionIndependentProgId { get; set; }
        public string Description { get; set; }
        public string VendorInfo { get; set; }
        /// <summary>Component categories (OPC server categories) with their descriptions.</summary>
        public List<KeyValuePair<Guid, string>> Categories { get; } = new List<KeyValuePair<Guid, string>>();
    }
}
