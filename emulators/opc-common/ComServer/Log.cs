using System;

namespace OpcClassic.Common.ComServer
{
    public static class Log
    {
        private static readonly object Gate = new object();
        public static bool Verbose { get; set; }

        public static void Info(string msg) => Write(ConsoleColor.Gray, msg);
        public static void Debug(string msg) { if (Verbose) Write(ConsoleColor.DarkGray, msg); }
        public static void Warn(string msg) => Write(ConsoleColor.Yellow, msg);
        public static void Error(string msg) => Write(ConsoleColor.Red, msg);

        private static void Write(ConsoleColor color, string msg)
        {
            lock (Gate)
            {
                try
                {
                    var old = Console.ForegroundColor;
                    Console.ForegroundColor = color;
                    Console.WriteLine($"{DateTime.Now:HH:mm:ss.fff} {msg}");
                    Console.ForegroundColor = old;
                }
                catch { /* no console */ }
            }
        }
    }
}
