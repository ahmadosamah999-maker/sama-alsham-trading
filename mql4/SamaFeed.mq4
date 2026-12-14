//+------------------------------------------------------------------+
//| SamaFeed.mq4 - Sama Al-Sham Trading 3.0                          |
//|                                                                  |
//| READ-ONLY. Sends the closed gold candles (M5, M15, H1, H4, D1)   |
//| and the current price of YOUR broker to your Sama server.        |
//| It contains no trading function at all: no OrderSend,            |
//| OrderClose, OrderModify or OrderDelete. It cannot trade.         |
//+------------------------------------------------------------------+
#property copyright "Sama Al-Sham Trading"
#property version   "3.00"
#property strict

input string ServerUrl    = "https://webcgpwpesoqsngnnwwa.supabase.co/functions/v1/sama-trading-signals?ingest=1";
input string ApiKey       = "";    // the key from the setup guide
input int    HistoryBars  = 3000;  // candles per timeframe sent on the first start
input int    HeartbeatSec = 15;    // how often the current price is sent

#define TF_COUNT 5
int      g_periods[TF_COUNT] = {PERIOD_M5, PERIOD_M15, PERIOD_H1, PERIOD_H4, PERIOD_D1};
string   g_names[TF_COUNT]   = {"5m", "15m", "1h", "4h", "1d"};
datetime g_lastSent[TF_COUNT];
datetime g_lastBeat = 0;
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
   // Brokers run on whole hours from UTC; rounding removes clock jitter.
   g_offset = (int)MathRound(diff / 3600.0) * 3600;
   g_lastTick = TimeLocal();
   g_ready = true;
  }

//+------------------------------------------------------------------+
void OnTimer()
  {
   if(!g_ready)
      return;
   // No tick for 2 minutes: the market is closed or quiet. Nothing new to send.
   if(TimeLocal() - g_lastTick > 120)
      return;
   RefreshRates();
   for(int k = 0; k < TF_COUNT; k++)
     {
      if(!SendTimeframe(k))
         return; // try again on the next timer
     }
   if(TimeLocal() - g_lastBeat >= HeartbeatSec)
     {
      if(Post("5m", ""))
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
      if(!Post(g_names[k], bars))
         return(false);
     }
   g_lastSent[k] = newest;
   g_lastBeat = TimeLocal();
   return(true);
  }

//+------------------------------------------------------------------+
string Px(double v)
  {
   return(DoubleToString(v, Digits));
  }

//+------------------------------------------------------------------+
//| One HTTPS POST to the server. Returns true when it was stored.   |
//+------------------------------------------------------------------+
bool Post(string tf, string bars)
  {
   string body = "{\"symbol\":\"" + Symbol() + "\""
                 + ",\"digits\":" + IntegerToString(Digits)
                 + ",\"bid\":" + Px(Bid)
                 + ",\"ask\":" + Px(Ask)
                 + ",\"time\":" + IntegerToString((long)(TimeCurrent() - g_offset))
                 + ",\"tf\":\"" + tf + "\""
                 + ",\"bars\":[" + bars + "]}";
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
