namespace OpcClassic.Common.Interop
{
    public static class HR
    {
        public const int S_OK = 0, S_FALSE = 1;
        public const int E_NOTIMPL = unchecked((int)0x80004001);
        public const int E_NOINTERFACE = unchecked((int)0x80004002);
        public const int E_POINTER = unchecked((int)0x80004003);
        public const int E_FAIL = unchecked((int)0x80004005);
        public const int E_OUTOFMEMORY = unchecked((int)0x8007000E);
        public const int E_INVALIDARG = unchecked((int)0x80070057);
        public const int CLASS_E_NOAGGREGATION = unchecked((int)0x80040110);
        public const int CONNECT_E_NOCONNECTION = unchecked((int)0x80040200);
        public const int CONNECT_E_ADVISELIMIT = unchecked((int)0x80040201);
        public const int CONNECT_E_CANNOTCONNECT = unchecked((int)0x80040202);

        // OPC DA
        public const int OPC_E_INVALIDHANDLE = unchecked((int)0xC0040001);
        public const int OPC_E_BADTYPE = unchecked((int)0xC0040004);
        public const int OPC_E_PUBLIC = unchecked((int)0xC0040005);
        public const int OPC_E_BADRIGHTS = unchecked((int)0xC0040006);
        public const int OPC_E_UNKNOWNITEMID = unchecked((int)0xC0040007);
        public const int OPC_E_INVALIDITEMID = unchecked((int)0xC0040008);
        public const int OPC_E_INVALIDFILTER = unchecked((int)0xC0040009);
        public const int OPC_E_UNKNOWNPATH = unchecked((int)0xC004000A);
        public const int OPC_E_RANGE = unchecked((int)0xC004000B);
        public const int OPC_E_DUPLICATENAME = unchecked((int)0xC004000C);
        public const int OPC_S_UNSUPPORTEDRATE = 0x0004000D;
        public const int OPC_S_CLAMP = 0x0004000E;
        public const int OPC_S_INUSE = 0x0004000F;
        public const int OPC_E_NOTFOUND = unchecked((int)0xC0040011);
        public const int OPC_E_INVALID_PID = unchecked((int)0xC0040203);

        // OPC HDA
        public const int OPC_E_MAXEXCEEDED = unchecked((int)0xC0041001);
        public const int OPC_S_NODATA = 0x40041002;
        public const int OPC_S_MOREDATA = 0x40041003;
        public const int OPC_E_INVALIDAGGREGATE = unchecked((int)0xC0041004);
        public const int OPC_S_CURRENTVALUE = 0x40041005;
        public const int OPC_S_EXTRADATA = 0x40041006;
        public const int OPC_W_NOFILTER = unchecked((int)0x80041007);
        public const int OPC_E_UNKNOWNATTRID = unchecked((int)0xC0041008);
        public const int OPC_E_NOT_AVAIL = unchecked((int)0xC0041009);
        public const int OPC_E_INVALIDDATATYPE = unchecked((int)0xC004100A);
        public const int OPC_E_INVALIDATTRID = unchecked((int)0xC004100C);

        public static bool Failed(int hr) => hr < 0;

        public static string Describe(int hr)
        {
            switch (hr)
            {
                case S_OK: return "The operation succeeded.";
                case S_FALSE: return "The operation succeeded with partial errors.";
                case E_FAIL: return "Unspecified error.";
                case E_INVALIDARG: return "The value of one or more parameters was not valid.";
                case E_NOTIMPL: return "Not implemented.";
                case E_NOINTERFACE: return "No such interface supported.";
                case OPC_E_INVALIDHANDLE: return "The value of the handle is invalid.";
                case OPC_E_BADTYPE: return "The server cannot convert the data between the requested data type and the canonical data type.";
                case OPC_E_PUBLIC: return "The requested operation cannot be done on a public group.";
                case OPC_E_BADRIGHTS: return "The item's access rights do not allow the operation.";
                case OPC_E_UNKNOWNITEMID: return "The item ID is not defined in the server address space.";
                case OPC_E_INVALIDITEMID: return "The item ID does not conform to the server's syntax.";
                case OPC_E_INVALIDFILTER: return "The filter string was not valid.";
                case OPC_E_UNKNOWNPATH: return "The item's access path is not known to the server.";
                case OPC_E_RANGE: return "The value was out of range.";
                case OPC_E_DUPLICATENAME: return "Duplicate name not allowed.";
                case OPC_S_UNSUPPORTEDRATE: return "The server does not support the requested data rate but will use the closest available rate.";
                case OPC_S_CLAMP: return "A value passed to write was accepted but the output was clamped.";
                case OPC_S_INUSE: return "The operation cannot be performed because the object is being referenced.";
                case OPC_E_NOTFOUND: return "The requested object was not found.";
                case OPC_E_INVALID_PID: return "The specified property ID is not valid for the item.";
                case OPC_E_MAXEXCEEDED: return "The maximum number of values requested exceeds the server's limit.";
                case OPC_S_NODATA: return "There is no data within the specified parameters.";
                case OPC_S_MOREDATA: return "There is more data satisfying the query than was returned.";
                case OPC_E_INVALIDAGGREGATE: return "The aggregate requested is not valid.";
                case OPC_S_CURRENTVALUE: return "The server only returns current values for the requested item attributes.";
                case OPC_S_EXTRADATA: return "Additional data satisfying the query was found.";
                case OPC_W_NOFILTER: return "The server does not support this filter.";
                case OPC_E_UNKNOWNATTRID: return "The server does not support this attribute.";
                case OPC_E_NOT_AVAIL: return "The requested aggregate is not available for the specified item.";
                case OPC_E_INVALIDDATATYPE: return "The supplied value for the attribute is not a correct data type.";
                case OPC_E_INVALIDATTRID: return "The attribute ID is not valid.";
                default:
                    try { return new System.ComponentModel.Win32Exception(hr).Message; }
                    catch { return "Unknown error 0x" + hr.ToString("X8"); }
            }
        }
    }

    public static class OpcConst
    {
        public const int OPC_DS_CACHE = 1, OPC_DS_DEVICE = 2;
        public const int OPC_NS_HIERARCHIAL = 1, OPC_NS_FLAT = 2;
        public const int OPC_BROWSE_UP = 1, OPC_BROWSE_DOWN = 2, OPC_BROWSE_TO = 3;
        public const int OPC_BRANCH = 1, OPC_LEAF = 2, OPC_FLAT = 3;
        public const int OPC_READABLE = 1, OPC_WRITEABLE = 2;
        public const int OPC_STATUS_RUNNING = 1;
        public const int OPC_ENUM_PRIVATE_CONNECTIONS = 1, OPC_ENUM_PUBLIC_CONNECTIONS = 2, OPC_ENUM_ALL_CONNECTIONS = 3,
            OPC_ENUM_PRIVATE = 4, OPC_ENUM_PUBLIC = 5, OPC_ENUM_ALL = 6;

        public const short QUALITY_GOOD = 0xC0, QUALITY_BAD = 0x00, QUALITY_OUT_OF_SERVICE = 0x1C,
            QUALITY_UNCERTAIN = 0x40, QUALITY_LAST_USABLE = 0x44, QUALITY_CONFIG_ERROR = 0x04;

        // HDA
        public const int OPCHDA_UP = 1, OPCHDA_DOWN = 2, OPCHDA_INDETERMINATE = 3;
        public const int OPCHDA_BRANCH = 1, OPCHDA_LEAF = 2, OPCHDA_FLAT = 3, OPCHDA_ITEMS = 4;
        public const int OPCHDA_BROWSE_UP = 1, OPCHDA_BROWSE_DOWN = 2, OPCHDA_BROWSE_DIRECT = 3;
        public const int OPCHDA_EQUAL = 1, OPCHDA_LESS = 2, OPCHDA_LESSEQUAL = 3, OPCHDA_GREATER = 4, OPCHDA_GREATEREQUAL = 5, OPCHDA_NOTEQUAL = 6;

        public const int OPCHDA_EXTRADATA = 0x00010000, OPCHDA_INTERPOLATED = 0x00020000, OPCHDA_RAW = 0x00040000,
            OPCHDA_CALCULATED = 0x00080000, OPCHDA_NOBOUND = 0x00100000, OPCHDA_NODATA = 0x00200000,
            OPCHDA_DATALOST = 0x00400000, OPCHDA_CONVERSION = 0x00800000, OPCHDA_PARTIAL = 0x01000000;

        // HDA item attributes
        public const int OPCHDA_DATA_TYPE = 1, OPCHDA_DESCRIPTION = 2, OPCHDA_ENG_UNITS = 3, OPCHDA_STEPPED = 4,
            OPCHDA_ARCHIVING = 5, OPCHDA_DERIVE_EQUATION = 6, OPCHDA_NODE_NAME = 7, OPCHDA_PROCESS_NAME = 8,
            OPCHDA_SOURCE_NAME = 9, OPCHDA_SOURCE_TYPE = 10, OPCHDA_NORMAL_MAXIMUM = 11, OPCHDA_NORMAL_MINIMUM = 12,
            OPCHDA_ITEMID = 13;

        // HDA aggregates
        public const int OPCHDA_NOAGGREGATE = 0, OPCHDA_INTERPOLATIVE = 1, OPCHDA_TOTAL = 2, OPCHDA_AVERAGE = 3,
            OPCHDA_TIMEAVERAGE = 4, OPCHDA_COUNT = 5, OPCHDA_STDEV = 6, OPCHDA_MINIMUMACTUALTIME = 7, OPCHDA_MINIMUM = 8,
            OPCHDA_MAXIMUMACTUALTIME = 9, OPCHDA_MAXIMUM = 10, OPCHDA_START = 11, OPCHDA_END = 12, OPCHDA_DELTA = 13,
            OPCHDA_REGSLOPE = 14, OPCHDA_REGCONST = 15, OPCHDA_REGDEV = 16, OPCHDA_VARIANCE = 17, OPCHDA_RANGE = 18,
            OPCHDA_DURATIONGOOD = 19, OPCHDA_DURATIONBAD = 20, OPCHDA_PERCENTGOOD = 21, OPCHDA_PERCENTBAD = 22,
            OPCHDA_WORSTQUALITY = 23, OPCHDA_ANNOTATIONS = 24;
    }

    /// <summary>VARTYPE values used by the emulators.</summary>
    public static class VT
    {
        public const short EMPTY = 0, NULL = 1, I2 = 2, I4 = 3, R4 = 4, R8 = 5, CY = 6, DATE = 7, BSTR = 8, BOOL = 11,
            VARIANT = 12, I1 = 16, UI1 = 17, UI2 = 18, UI4 = 19, I8 = 20, UI8 = 21, INT = 22, UINT = 23;
    }
}
