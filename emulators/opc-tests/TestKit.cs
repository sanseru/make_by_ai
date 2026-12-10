using System;
using System.Collections.Generic;

namespace OpcClassic.Tests
{
    internal static class T
    {
        public static int Passed, Failed;
        public static readonly List<string> Failures = new List<string>();
        private static string _section = "";

        public static void Section(string name)
        {
            _section = name;
            Console.WriteLine();
            Console.WriteLine("== " + name);
        }

        public static void Check(bool ok, string what)
        {
            if (ok) { Passed++; Console.WriteLine("  ok   " + what); }
            else { Failed++; Failures.Add(_section + ": " + what); Console.WriteLine("  FAIL " + what); }
        }

        public static void Eq<TV>(TV expected, TV actual, string what) =>
            Check(EqualityComparer<TV>.Default.Equals(expected, actual), $"{what} (expected {expected}, got {actual})");

        public static void Hr(int expected, int actual, string what) =>
            Check(expected == actual, $"{what} (expected 0x{expected:X8}, got 0x{actual:X8})");

        public static void Run(string name, Action test)
        {
            Section(name);
            try { test(); }
            catch (Exception ex) { Check(false, "exception: " + ex); }
        }
    }
}
