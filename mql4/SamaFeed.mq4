//+------------------------------------------------------------------+
//| SamaFeed.mq4 - Sama Al-Sham Trading 4.6                          |
//|                                                                  |
//| READ-ONLY. Sends the closed gold candles (M5, M15, H1, H4, D1),  |
//| the current price of YOUR broker, and the hourly closes of       |
//| EURUSD and USDJPY (the dollar's strength) to your Sama server.   |
//| It contains no trading function at all: no OrderSend,            |
//| OrderClose, OrderModify or OrderDelete. It cannot trade.         |
//+------------------------------------------------------------------+
#property copyright "Sama Al-Sham Trading"
#property version   "4.62"
#property strict

input string ServerUrl    = "https://webcgpwpesoqsngnnwwa.supabase.co/functions/v1/sama-trading-signals?ingest=1";
input string ApiKey       = "";    // the key from the setup guide
input int    HistoryBars  = 3000;  // candles per timeframe sent on the first start
input int    HeartbeatSec = 15;    // how often the current price is sent
input string UsdPairs     = "EURUSD,USDJPY,XAGUSD"; // dollar pairs and silver (empty = none)

string   g_pairs[];
datetime g_pairSent[];

#define TF_COUNT 5
int      g_periods[TF_COUNT] = {PERIOD_M5, PERIOD_M15, PERIOD_H1, PERIOD_H4, PERIOD_D1};
string   g_names[TF_COUNT]   = {"5m", "15m", "1h", "4h", "1d"};
datetime g_lastSent[TF_COUNT];
datetime g_lastBeat = 0;
datetime g_lastStatus = 0; // local time of the last status report
datetime g_lastTick = 0;   // local time of the last tick
int      g_offset   = 0;   // broker time minus UTC, in seconds
bool     g_ready    = false;

//+------------------------------------------------------------------+
int OnInit()
  {
   if(StringLen(ApiKey) < 16)
     {
      Alert("SamaFeed: put your ApiKey from the setup guide in the inputs.");
      return(INIT_PARAMETERS_INCORRECT);
     }
   for(int i = 0; i < TF_COUNT; i++)
      g_lastSent[i] = 0;
   // The broker's own names: the gold symbol's suffix (".m", "m", "#") is added to each pair.
   string suffix = StringSubstr(Symbol(), 6);
   string parts[];
   int n = StringSplit(UsdPairs, ',', parts);
   ArrayResize(g_pairs, 0);
   for(int k = 0; k < n; k++)
     {
      string name = parts[k];
      StringTrimLeft(name);
      StringTrimRight(name);
      if(name == "")
         continue;
      string sym = name + suffix;
      if(!SymbolSelect(sym, true))
        {
         sym = name;
         if(!SymbolSelect(sym, true))
           {
            Print("SamaFeed: ", name, " not found at this broker; the dollar reading will skip it.");
            continue;
           }
        }
      int m = ArraySize(g_pairs);
      ArrayResize(g_pairs, m + 1);
      g_pairs[m] = sym;
     }
   ArrayResize(g_pairSent, ArraySize(g_pairs));
   for(int k = 0; k < ArraySize(g_pairSent); k++)
      g_pairSent[k] = 0;
   EventSetTimer(2);
   Print("SamaFeed started on ", Symbol(), ". Read-only: it has no trading functions.");
   return(INIT_SUCCEEDED);
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   EventKillTimer();
  }

//+------------------------------------------------------------------+
//| A tick means the broker clock is live: measure its offset to UTC. |
//+------------------------------------------------------------------+
void OnTick()
  {
   int diff = (int)(TimeCurrent() - TimeGMT());
   // A stale broker clock (market closed, e.g. on Sunday) gives a "difference" of days: no
   // broker is more than 14 hours from UTC, so such a tick is ignored and nothing is sent.
   if(MathAbs(diff) > 14 * 3600)
      return;
   // Brokers run on whole hours from UTC; rounding removes clock jitter.
   g_offset = (int)MathRound(diff / 3600.0) * 3600;
   g_lastTick = TimeLocal();
   g_ready = true;
  }

//+------------------------------------------------------------------+
void OnTimer()
  {
   // No price for 2 minutes (or none since the start): nothing new to send, but say once a
   // minute that SamaFeed is alive and whether MT4 is connected to the broker's server, so the
   // server can tell "not connected" apart from "MT4 closed".
   if(!g_ready || TimeLocal() - g_lastTick > 120)
     {
      if(TimeLocal() - g_lastStatus >= 60)
        {
         if(PostStatus())
            g_lastStatus = TimeLocal();
        }
      return;
     }
   RefreshRates();
   for(int k = 0; k < TF_COUNT; k++)
     {
      if(!SendTimeframe(k))
         return; // try again on the next timer
     }
   for(int k = 0; k < ArraySize(g_pairs); k++)
      SendPair(k); // a missing pair must never stop the gold feed
   if(TimeLocal() - g_lastBeat >= HeartbeatSec)
     {
      if(Post(Symbol(), "5m", ""))
         g_lastBeat = TimeLocal();
     }
  }

//+------------------------------------------------------------------+
//| Sends every closed candle of one timeframe not sent yet.         |
//+------------------------------------------------------------------+
bool SendTimeframe(int k)
  {
   int period = g_periods[k];
   datetime newest = iTime(Symbol(), period, 1);   // the newest CLOSED candle
   if(newest == 0 || newest <= g_lastSent[k])
      return(true);

   int count;
   if(g_lastSent[k] == 0)
      count = MathMin(HistoryBars, iBars(Symbol(), period) - 1);
   else
      count = MathMax(1, iBarShift(Symbol(), period, g_lastSent[k], false));
   if(count < 1)
      return(true);

   // Oldest first, at most 500 candles per request.
   for(int start = count; start >= 1; start -= 500)
     {
      int stop = MathMax(1, start - 499);
      string bars = "";
      for(int s = start; s >= stop; s--)
        {
         datetime t = iTime(Symbol(), period, s);
         if(t == 0)
            continue;
         if(bars != "")
            bars += ",";
         bars += "[" + IntegerToString((long)(t - g_offset))
                 + "," + Px(iOpen(Symbol(), period, s))
                 + "," + Px(iHigh(Symbol(), period, s))
                 + "," + Px(iLow(Symbol(), period, s))
                 + "," + Px(iClose(Symbol(), period, s))
                 + "," + IntegerToString((long)iVolume(Symbol(), period, s)) + "]";
        }
      if(!Post(Symbol(), g_names[k], bars))
         return(false);
     }
   g_lastSent[k] = newest;
   g_lastBeat = TimeLocal();
   return(true);
  }

//+------------------------------------------------------------------+
//| Hourly closed candles of one dollar pair not sent yet (48 on start).|
//+------------------------------------------------------------------+
void SendPair(int k)
  {
   string sym = g_pairs[k];
   datetime newest = iTime(sym, PERIOD_H1, 1);
   if(newest == 0 || newest <= g_pairSent[k])
      return;
   int count = (g_pairSent[k] == 0) ? 48 : MathMax(1, iBarShift(sym, PERIOD_H1, g_pairSent[k], false));
   int digits = (int)MarketInfo(sym, MODE_DIGITS);
   string bars = "";
   for(int s = MathMin(count, iBars(sym, PERIOD_H1) - 1); s >= 1; s--)
     {
      datetime t = iTime(sym, PERIOD_H1, s);
      if(t == 0)
         continue;
      if(bars != "")
         bars += ",";
      bars += "[" + IntegerToString((long)(t - g_offset))
              + "," + DoubleToString(iOpen(sym, PERIOD_H1, s), digits)
              + "," + DoubleToString(iHigh(sym, PERIOD_H1, s), digits)
              + "," + DoubleToString(iLow(sym, PERIOD_H1, s), digits)
              + "," + DoubleToString(iClose(sym, PERIOD_H1, s), digits)
              + "," + IntegerToString((long)iVolume(sym, PERIOD_H1, s)) + "]";
     }
   if(bars != "" && Post(sym, "1h", bars))
      g_pairSent[k] = newest;
  }

//+------------------------------------------------------------------+
//| The candles open right now: open time (UTC) and open price.      |
//+------------------------------------------------------------------+
string Forming()
  {
   int    periods[6] = {PERIOD_M5, PERIOD_M15, PERIOD_M30, PERIOD_H1, PERIOD_H4, PERIOD_D1};
   string names[6]   = {"5m", "15m", "30m", "1h", "4h", "1d"};
   string out = "{";
   for(int k = 0; k < 6; k++)
     {
      datetime t = iTime(Symbol(), periods[k], 0);
      if(t == 0)
         continue;
      if(out != "{")
         out += ",";
      out += "\"" + names[k] + "\":[" + IntegerToString((long)(t - g_offset)) + "," + Px(iOpen(Symbol(), periods[k], 0)) + "]";
     }
   return(out + "}");
  }

//+------------------------------------------------------------------+
string Px(double v)
  {
   return(DoubleToString(v, Digits));
  }

//+------------------------------------------------------------------+
//| SamaFeed's own state: connected to the broker? seconds without a price.|
//+------------------------------------------------------------------+
bool PostStatus()
  {
   long idle = (g_lastTick == 0) ? 999999 : (long)(TimeLocal() - g_lastTick);
   string body = "{\"symbol\":\"" + Symbol() + "\""
                 + ",\"status\":{\"connected\":" + (IsConnected() ? "true" : "false")
                 + ",\"idleSec\":" + IntegerToString(idle) + "}}";
   return(Send(body));
  }

//+------------------------------------------------------------------+
//| One HTTPS POST to the server. Returns true when it was stored.   |
//+------------------------------------------------------------------+
bool Post(string sym, string tf, string bars)
  {
   int digits = (int)MarketInfo(sym, MODE_DIGITS);
   string body = "{\"symbol\":\"" + sym + "\""
                 + ",\"digits\":" + IntegerToString(digits)
                 + ",\"bid\":" + DoubleToString(MarketInfo(sym, MODE_BID), digits)
                 + ",\"ask\":" + DoubleToString(MarketInfo(sym, MODE_ASK), digits)
                 + ",\"time\":" + IntegerToString((long)(TimeCurrent() - g_offset))
                 + ",\"tf\":\"" + tf + "\""
                 + (sym == Symbol() ? ",\"forming\":" + Forming() : "")
                 + ",\"bars\":[" + bars + "]}";
   return(Send(body));
  }

//+------------------------------------------------------------------+
bool Send(string body)
  {
   char data[];
   char result[];
   string resultHeaders;
   int n = StringToCharArray(body, data, 0, StringLen(body), CP_UTF8);
   ArrayResize(data, n);
   string headers = "Content-Type: application/json\r\nx-sama-key: " + ApiKey + "\r\n";

   ResetLastError();
   int code = WebRequest("POST", ServerUrl, headers, 15000, data, result, resultHeaders);
   if(code == -1)
     {
      int err = GetLastError();
      if(err == 4060)
         Alert("SamaFeed: allow the server address in Tools > Options > Expert Advisors > Allow WebRequest.");
      else
         Print("SamaFeed: network error ", err, ". Will retry.");
      return(false);
     }
   if(code != 200)
     {
      Print("SamaFeed: server refused (", code, "): ", CharArrayToString(result));
      return(false);
     }
   return(true);
  }
//+------------------------------------------------------------------+
