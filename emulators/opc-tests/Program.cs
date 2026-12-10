using System;
using System.Linq;

namespace OpcClassic.Tests
{
    public static class Program
    {
        [MTAThread]
        public static int Main(string[] args)
        {
            Console.WriteLine($"OPC Classic emulator tests ({(IntPtr.Size == 8 ? "x64" : "x86")} process)");
            if (args.Contains("--com"))
            {
                // Needs the servers registered (/regserver): real out-of-process activation through DCOM.
                ComActivationTests.Run();
            }
            else
            {
                CommonTests.Run();
                DaTests.Run();
                HdaTests.Run();
            }

            Console.WriteLine();
            Console.WriteLine($"Passed: {T.Passed}, failed: {T.Failed}");
            foreach (var f in T.Failures) Console.WriteLine("  - " + f);
            return T.Failed == 0 ? 0 : 1;
        }
    }
}
