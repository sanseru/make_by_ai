using System;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;

// OPC Common 1.10, DA 2.05a and HDA 1.20 custom interfaces, declared from the published IDL.
// Every method is PreserveSig and uses raw pointers for arrays and structures, so the server
// controls CoTaskMem ownership exactly as the specification requires (out arrays are allocated
// by the server and freed by the client).
namespace OpcClassic.Common.Interop
{
    public static class OpcCategories
    {
        public static readonly Guid Da10 = new Guid("63D5F430-CFE4-11d1-B2C8-0060083BA1FB");
        public static readonly Guid Da20 = new Guid("63D5F432-CFE4-11d1-B2C8-0060083BA1FB");
        public static readonly Guid Da30 = new Guid("CC603642-66D7-48f1-B69A-B625E73652D7");
        public static readonly Guid Hda10 = new Guid("7DE5B060-E089-11d2-A5E6-000086339399");
    }

    // ---------------- OPC Common ----------------

    [ComImport, Guid("F31DFDE2-07B6-11d2-B2D8-0060083BA1FB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCCommon
    {
        [PreserveSig] int SetLocaleID(int dwLcid);
        [PreserveSig] int GetLocaleID(out int pdwLcid);
        [PreserveSig] int QueryAvailableLocaleIDs(out int pdwCount, out IntPtr pdwLcid);
        [PreserveSig] int GetErrorString(int dwError, out IntPtr ppString);
        [PreserveSig] int SetClientName([MarshalAs(UnmanagedType.LPWStr)] string szName);
    }

    [ComImport, Guid("F31DFDE1-07B6-11d2-B2D8-0060083BA1FB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCShutdown
    {
        [PreserveSig] int ShutdownRequest([MarshalAs(UnmanagedType.LPWStr)] string szReason);
    }

    // ---------------- OPC DA 2.05a ----------------

    [ComImport, Guid("39c13a4d-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCServer
    {
        [PreserveSig] int AddGroup([MarshalAs(UnmanagedType.LPWStr)] string szName, int bActive, int dwRequestedUpdateRate, int hClientGroup,
            IntPtr pTimeBias, IntPtr pPercentDeadband, int dwLCID, out int phServerGroup, out int pRevisedUpdateRate, ref Guid riid, out IntPtr ppUnk);
        [PreserveSig] int GetErrorString(int dwError, int dwLocale, out IntPtr ppString);
        [PreserveSig] int GetGroupByName([MarshalAs(UnmanagedType.LPWStr)] string szName, ref Guid riid, out IntPtr ppUnk);
        [PreserveSig] int GetStatus(out IntPtr ppServerStatus);
        [PreserveSig] int RemoveGroup(int hServerGroup, int bForce);
        [PreserveSig] int CreateGroupEnumerator(int dwScope, ref Guid riid, out IntPtr ppUnk);
    }

    [ComImport, Guid("39c13a4f-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCBrowseServerAddressSpace
    {
        [PreserveSig] int QueryOrganization(out int pNameSpaceType);
        [PreserveSig] int ChangeBrowsePosition(int dwBrowseDirection, [MarshalAs(UnmanagedType.LPWStr)] string szString);
        [PreserveSig] int BrowseOPCItemIDs(int dwBrowseFilterType, [MarshalAs(UnmanagedType.LPWStr)] string szFilterCriteria,
            short vtDataTypeFilter, int dwAccessRightsFilter, out IntPtr ppIEnumString);
        [PreserveSig] int GetItemID([MarshalAs(UnmanagedType.LPWStr)] string szItemDataID, out IntPtr szItemID);
        [PreserveSig] int BrowseAccessPaths([MarshalAs(UnmanagedType.LPWStr)] string szItemID, out IntPtr ppIEnumString);
    }

    [ComImport, Guid("39c13a72-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCItemProperties
    {
        [PreserveSig] int QueryAvailableProperties([MarshalAs(UnmanagedType.LPWStr)] string szItemID, out int pdwCount,
            out IntPtr ppPropertyIDs, out IntPtr ppDescriptions, out IntPtr ppvtDataTypes);
        [PreserveSig] int GetItemProperties([MarshalAs(UnmanagedType.LPWStr)] string szItemID, int dwCount, IntPtr pdwPropertyIDs,
            out IntPtr ppvData, out IntPtr ppErrors);
        [PreserveSig] int LookupItemIDs([MarshalAs(UnmanagedType.LPWStr)] string szItemID, int dwCount, IntPtr pdwPropertyIDs,
            out IntPtr ppszNewItemIDs, out IntPtr ppErrors);
    }

    [ComImport, Guid("39c13a50-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCGroupStateMgt
    {
        [PreserveSig] int GetState(out int pUpdateRate, out int pActive, out IntPtr ppName, out int pTimeBias,
            out float pPercentDeadband, out int pLCID, out int phClientGroup, out int phServerGroup);
        [PreserveSig] int SetState(IntPtr pRequestedUpdateRate, out int pRevisedUpdateRate, IntPtr pActive, IntPtr pTimeBias,
            IntPtr pPercentDeadband, IntPtr pLCID, IntPtr phClientGroup);
        [PreserveSig] int SetName([MarshalAs(UnmanagedType.LPWStr)] string szName);
        [PreserveSig] int CloneGroup([MarshalAs(UnmanagedType.LPWStr)] string szName, ref Guid riid, out IntPtr ppUnk);
    }

    [ComImport, Guid("39c13a54-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCItemMgt
    {
        [PreserveSig] int AddItems(int dwCount, IntPtr pItemArray, out IntPtr ppAddResults, out IntPtr ppErrors);
        [PreserveSig] int ValidateItems(int dwCount, IntPtr pItemArray, int bBlobUpdate, out IntPtr ppValidationResults, out IntPtr ppErrors);
        [PreserveSig] int RemoveItems(int dwCount, IntPtr phServer, out IntPtr ppErrors);
        [PreserveSig] int SetActiveState(int dwCount, IntPtr phServer, int bActive, out IntPtr ppErrors);
        [PreserveSig] int SetClientHandles(int dwCount, IntPtr phServer, IntPtr phClient, out IntPtr ppErrors);
        [PreserveSig] int SetDatatypes(int dwCount, IntPtr phServer, IntPtr pRequestedDatatypes, out IntPtr ppErrors);
        [PreserveSig] int CreateEnumerator(ref Guid riid, out IntPtr ppUnk);
    }

    [ComImport, Guid("39c13a52-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCSyncIO
    {
        [PreserveSig] int Read(int dwSource, int dwCount, IntPtr phServer, out IntPtr ppItemValues, out IntPtr ppErrors);
        [PreserveSig] int Write(int dwCount, IntPtr phServer, IntPtr pItemValues, out IntPtr ppErrors);
    }

    [ComImport, Guid("39c13a71-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCAsyncIO2
    {
        [PreserveSig] int Read(int dwCount, IntPtr phServer, int dwTransactionID, out int pdwCancelID, out IntPtr ppErrors);
        [PreserveSig] int Write(int dwCount, IntPtr phServer, IntPtr pItemValues, int dwTransactionID, out int pdwCancelID, out IntPtr ppErrors);
        [PreserveSig] int Refresh2(int dwSource, int dwTransactionID, out int pdwCancelID);
        [PreserveSig] int Cancel2(int dwCancelID);
        [PreserveSig] int SetEnable(int bEnable);
        [PreserveSig] int GetEnable(out int pbEnable);
    }

    [ComImport, Guid("39c13a70-011e-11d0-9675-0020afd8adb3"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCDataCallback
    {
        [PreserveSig] int OnDataChange(int dwTransid, int hGroup, int hrMasterquality, int hrMastererror, int dwCount,
            IntPtr phClientItems, IntPtr pvValues, IntPtr pwQualities, IntPtr pftTimeStamps, IntPtr pErrors);
        [PreserveSig] int OnReadComplete(int dwTransid, int hGroup, int hrMasterquality, int hrMastererror, int dwCount,
            IntPtr phClientItems, IntPtr pvValues, IntPtr pwQualities, IntPtr pftTimeStamps, IntPtr pErrors);
        [PreserveSig] int OnWriteComplete(int dwTransid, int hGroup, int hrMastererr, int dwCount, IntPtr pClienthandles, IntPtr pErrors);
        [PreserveSig] int OnCancelComplete(int dwTransid, int hGroup);
    }

    // ---------------- OPC HDA 1.20 ----------------

    [ComImport, Guid("1F1217B0-DEE0-11d2-A5E5-000086339399"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCHDA_Server
    {
        [PreserveSig] int GetItemAttributes(out int pdwCount, out IntPtr ppdwAttrID, out IntPtr ppszAttrName, out IntPtr ppszAttrDesc, out IntPtr ppvtAttrDataType);
        [PreserveSig] int GetAggregates(out int pdwCount, out IntPtr ppdwAggrID, out IntPtr ppszAggrName, out IntPtr ppszAggrDesc);
        [PreserveSig] int GetHistorianStatus(out int pwStatus, out IntPtr pftCurrentTime, out IntPtr pftStartTime, out short pwMajorVersion,
            out short wMinorVersion, out short pwBuildNumber, out int pdwMaxReturnValues, out IntPtr ppszStatusString, out IntPtr ppszVendorInfo);
        [PreserveSig] int GetItemHandles(int dwCount, IntPtr pszItemID, IntPtr phClient, out IntPtr pphServer, out IntPtr ppErrors);
        [PreserveSig] int ReleaseItemHandles(int dwCount, IntPtr phServer, out IntPtr ppErrors);
        [PreserveSig] int ValidateItemIDs(int dwCount, IntPtr pszItemID, out IntPtr ppErrors);
        [PreserveSig] int CreateBrowse(int dwCount, IntPtr pdwAttrID, IntPtr pOperator, IntPtr vFilter, out IntPtr pphBrowser, out IntPtr ppErrors);
    }

    [ComImport, Guid("1F1217B1-DEE0-11d2-A5E5-000086339399"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCHDA_Browser
    {
        [PreserveSig] int GetEnum(int dwBrowseType, out IntPtr ppIEnumString);
        [PreserveSig] int ChangeBrowsePosition(int dwBrowseDirection, [MarshalAs(UnmanagedType.LPWStr)] string szString);
        [PreserveSig] int GetItemID([MarshalAs(UnmanagedType.LPWStr)] string szNode, out IntPtr pszItemID);
        [PreserveSig] int GetBranchPosition(out IntPtr pszBranchPos);
    }

    [ComImport, Guid("1F1217B2-DEE0-11d2-A5E5-000086339399"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IOPCHDA_SyncRead
    {
        [PreserveSig] int ReadRaw(IntPtr htStartTime, IntPtr htEndTime, int dwNumValues, int bBounds, int dwNumItems, IntPtr phServer,
            out IntPtr ppItemValues, out IntPtr ppErrors);
        [PreserveSig] int ReadProcessed(IntPtr htStartTime, IntPtr htEndTime, FILETIME ftResampleInterval, int dwNumItems, IntPtr phServer,
            IntPtr haAggregate, out IntPtr ppItemValues, out IntPtr ppErrors);
        [PreserveSig] int ReadAtTime(int dwNumTimeStamps, IntPtr ftTimeStamps, int dwNumItems, IntPtr phServer,
            out IntPtr ppItemValues, out IntPtr ppErrors);
        [PreserveSig] int ReadModified(IntPtr htStartTime, IntPtr htEndTime, int dwNumValues, int dwNumItems, IntPtr phServer,
            out IntPtr ppItemValues, out IntPtr ppErrors);
        [PreserveSig] int ReadAttribute(IntPtr htStartTime, IntPtr htEndTime, int hServer, int dwNumAttributes, IntPtr pdwAttributeIDs,
            out IntPtr ppAttributeValues, out IntPtr ppErrors);
    }

    // ---------------- Standard COM ----------------

    [ComImport, Guid("00000001-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IClassFactory
    {
        [PreserveSig] int CreateInstance(IntPtr pUnkOuter, ref Guid riid, out IntPtr ppvObject);
        [PreserveSig] int LockServer([MarshalAs(UnmanagedType.Bool)] bool fLock);
    }

    /// <summary>IEnumString with raw pointers, so the server allocates the strings itself.</summary>
    [ComImport, Guid("00000101-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IEnumStringRaw
    {
        [PreserveSig] int Next(int celt, IntPtr rgelt, IntPtr pceltFetched);
        [PreserveSig] int Skip(int celt);
        [PreserveSig] int Reset();
        [PreserveSig] int Clone(out IntPtr ppenum);
    }

    [ComImport, Guid("00000100-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    public interface IEnumUnknownRaw
    {
        [PreserveSig] int Next(int celt, IntPtr rgelt, IntPtr pceltFetched);
        [PreserveSig] int Skip(int celt);
        [PreserveSig] int Reset();
        [PreserveSig] int Clone(out IntPtr ppenum);
    }

    // ---------------- Structures ----------------

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCITEMDEF
    {
        public IntPtr szAccessPath;
        public IntPtr szItemID;
        public int bActive;
        public int hClient;
        public int dwBlobSize;
        public IntPtr pBlob;
        public short vtRequestedDataType;
        public short wReserved;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCITEMRESULT
    {
        public int hServer;
        public short vtCanonicalDataType;
        public short wReserved;
        public int dwAccessRights;
        public int dwBlobSize;
        public IntPtr pBlob;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCSERVERSTATUS
    {
        public FILETIME ftStartTime;
        public FILETIME ftCurrentTime;
        public FILETIME ftLastUpdateTime;
        public int dwServerState;
        public int dwGroupCount;
        public int dwBandWidth;
        public short wMajorVersion;
        public short wMinorVersion;
        public short wBuildNumber;
        public short wReserved;
        public IntPtr szVendorInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCHDA_TIME
    {
        public int bString;
        public IntPtr szTime;
        public FILETIME ftTime;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCHDA_ITEM
    {
        public int hClient;
        public int haAggregate;
        public int dwCount;
        public IntPtr pftTimeStamps;
        public IntPtr pdwQualities;
        public IntPtr pvDataValues;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCHDA_MODIFIEDITEM
    {
        public int hClient;
        public int dwCount;
        public IntPtr pftTimeStamps;
        public IntPtr pdwQualities;
        public IntPtr pvDataValues;
        public IntPtr pftModificationTime;
        public IntPtr pEditType;
        public IntPtr szUser;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct OPCHDA_ATTRIBUTE
    {
        public int hClient;
        public int dwNumValues;
        public int dwAttributeID;
        public IntPtr ftTimeStamps;
        public IntPtr vAttributeValues;
    }

    /// <summary>OPCITEMSTATE contains a VARIANT, so it is written field by field.</summary>
    public static class OpcItemState
    {
        public const int OffsetClient = 0, OffsetTimestamp = 4, OffsetQuality = 12, OffsetValue = 16;
        public static int Size => OffsetValue + ComMem.VariantSize;
    }
}
