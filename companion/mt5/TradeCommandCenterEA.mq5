//+------------------------------------------------------------------+
//|                                       TradeCommandCenterEA.mq5   |
//|                    Trade Command Center MT5 - MQL5 Bridge Agent  |
//+------------------------------------------------------------------+
#property copyright "Trade Command Center MT5"
#property version   "2.00"
#property strict

#include <Trade\Trade.mqh>

input string InpBackendUrl      = "https://YOUR_COMMAND_CENTER_URL"; // Backend HTTPS URL (without trailing slash)
input string InpAgentToken      = "";                                // One-time Agent Token (tcc_mt5_...)
input string InpExecutionEnv    = "PC";                              // "PC" or "VPS"
input int    InpHeartbeatSec    = 1;                                 // Heartbeat interval (seconds)
input long   InpCopiedMagic     = 905001;                            // Magic number for copied trades
input int    InpSlippagePoints  = 30;                                // Max deviation in points

CTrade trade;
int    g_fencingToken   = 1;
bool   g_authorized     = false;
bool   g_isSyncing      = false;
long   g_recentCmdIds[64];
int    g_recentCmdIdx   = 0;

// Snapshot of Master positions to detect manual SL/TP changes immediately
ulong  g_snapTickets[];
double g_snapSl[];
double g_snapTp[];

//+------------------------------------------------------------------+
int OnInit()
{
   if(StringLen(InpAgentToken) < 10)
   {
      Print("TradeCommandCenterEA ERROR: Configure InpAgentToken en los parametros del EA.");
      return(INIT_PARAMETERS_INCORRECT);
   }
   if(StringFind(InpBackendUrl, "YOUR_COMMAND_CENTER_URL") >= 0 || StringLen(InpBackendUrl) < 10)
   {
      Print("TradeCommandCenterEA ERROR: Reemplace InpBackendUrl con la URL real de Trade Command Center MT5.");
      return(INIT_PARAMETERS_INCORRECT);
   }

   ArrayInitialize(g_recentCmdIds, 0);
   trade.SetExpertMagicNumber(InpCopiedMagic);
   trade.SetDeviationInPoints(InpSlippagePoints);
   trade.SetTypeFillingBySymbol(_Symbol);

   PrintFormat("TradeCommandCenterEA v2.00 iniciado | Cuenta=%I64d | Env=%s | Magic=%I64d | URL=%s",
               AccountInfoInteger(ACCOUNT_LOGIN), InpExecutionEnv, InpCopiedMagic, InpBackendUrl);

   EventSetTimer(MathMax(1, InpHeartbeatSec));
   SendHeartbeat();
   return(INIT_SUCCEEDED);
}

void OnDeinit(const int reason)
{
   EventKillTimer();
}

void OnTimer()
{
   CheckPositionModifications();
   SendHeartbeat();
}

//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction& trans,
                        const MqlTradeRequest& request,
                        const MqlTradeResult& result)
{
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD)
   {
      if(HistoryDealSelect(trans.deal))
      {
         long   magic          = HistoryDealGetInteger(trans.deal, DEAL_MAGIC);
         string comment        = HistoryDealGetString(trans.deal, DEAL_COMMENT);
         bool   isCopiedOrigin = (magic == InpCopiedMagic) || (StringFind(comment, "TCC_") == 0);
         if(isCopiedOrigin)
         {
            // Never re-emit copied trades back as Master origin events (anti-loop)
            SendHeartbeat();
            return;
         }

         long   entryType = HistoryDealGetInteger(trans.deal, DEAL_ENTRY);
         long   posId     = HistoryDealGetInteger(trans.deal, DEAL_POSITION_ID);
         string symbol    = HistoryDealGetString(trans.deal, DEAL_SYMBOL);
         double volume    = HistoryDealGetDouble(trans.deal, DEAL_VOLUME);
         double price     = HistoryDealGetDouble(trans.deal, DEAL_PRICE);
         double profit    = HistoryDealGetDouble(trans.deal, DEAL_PROFIT);
         double comm      = HistoryDealGetDouble(trans.deal, DEAL_COMMISSION);
         double swap      = HistoryDealGetDouble(trans.deal, DEAL_SWAP);
         long   dealType  = HistoryDealGetInteger(trans.deal, DEAL_TYPE);

         string eventType = "ORDER_OPEN";
         string direction = (dealType == DEAL_TYPE_BUY) ? "BUY" : "SELL";
         double sl = 0, tp = 0;
         double openPrice = price;
         double closePrice = 0;
         bool   posStillOpen = PositionSelectByTicket((ulong)posId);

         if(entryType == DEAL_ENTRY_IN)
         {
            eventType = "ORDER_OPEN";
            if(posStillOpen)
            {
               sl = PositionGetDouble(POSITION_SL);
               tp = PositionGetDouble(POSITION_TP);
               openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
               volume = PositionGetDouble(POSITION_VOLUME);
               direction = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "BUY" : "SELL";
            }
         }
         else
         {
            // DEAL_ENTRY_OUT / DEAL_ENTRY_INOUT / DEAL_ENTRY_OUT_BY
            closePrice = price;
            direction = (dealType == DEAL_TYPE_BUY) ? "SELL" : "BUY"; // Exit deal is opposite side
            if(posStillOpen)
            {
               eventType = "PARTIAL_CLOSE";
               volume = PositionGetDouble(POSITION_VOLUME);
               openPrice = PositionGetDouble(POSITION_PRICE_OPEN);
               sl = PositionGetDouble(POSITION_SL);
               tp = PositionGetDouble(POSITION_TP);
               direction = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "BUY" : "SELL";
            }
            else
            {
               eventType = "ORDER_CLOSE";
            }
         }

         string uid = StringFormat("mt5_%I64d_%I64d", AccountInfoInteger(ACCOUNT_LOGIN), posId);
         string payload = StringFormat(
            "{\"eventType\":\"%s\",\"originTradeUid\":\"%s\",\"brokerTicket\":\"%I64d\","
            "\"symbol\":\"%s\",\"direction\":\"%s\",\"volume\":%.4f,\"openPrice\":%.5f,"
            "\"closePrice\":%.5f,\"stopLoss\":%.5f,\"takeProfit\":%.5f,\"profit\":%.2f,"
            "\"commission\":%.2f,\"swap\":%.2f,\"isCopiedOrigin\":false,\"env\":\"%s\",\"fencingToken\":%d}",
            eventType, uid, posId, symbol, direction, volume, openPrice,
            closePrice, sl, tp, profit, comm, swap, InpExecutionEnv, g_fencingToken
         );

         PrintFormat("TradeCommandCenterEA: Emitiendo evento %s | %s %s %.2f | Ticket=%I64d",
                     eventType, symbol, direction, volume, posId);
         PostJson("/api/agent/event", payload);
         SendHeartbeat();
      }
   }
}

//+------------------------------------------------------------------+
void CheckPositionModifications()
{
   int total = PositionsTotal();
   ulong  currTickets[];
   double currSl[];
   double currTp[];

   ArrayResize(currTickets, total);
   ArrayResize(currSl, total);
   ArrayResize(currTp, total);
   ArrayInitialize(currTickets, 0);
   ArrayInitialize(currSl, 0.0);
   ArrayInitialize(currTp, 0.0);

   for(int i = 0; i < total; i++)
   {
      ulong tkt = PositionGetTicket(i);
      if(tkt == 0 || !PositionSelectByTicket(tkt)) continue;

      long   mgc      = PositionGetInteger(POSITION_MAGIC);
      string cmt      = PositionGetString(POSITION_COMMENT);
      bool   isCopied = (mgc == InpCopiedMagic) || (StringFind(cmt, "TCC_") == 0);

      double curSl  = PositionGetDouble(POSITION_SL);
      double curTp  = PositionGetDouble(POSITION_TP);
      double curVol = PositionGetDouble(POSITION_VOLUME);
      double curOp  = PositionGetDouble(POSITION_PRICE_OPEN);
      string curSym = PositionGetString(POSITION_SYMBOL);
      string curDir = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "BUY" : "SELL";

      currTickets[i] = tkt;
      currSl[i]      = curSl;
      currTp[i]      = curTp;

      if(!isCopied)
      {
         int prevCount = ArraySize(g_snapTickets);
         for(int j = 0; j < prevCount; j++)
         {
            if(g_snapTickets[j] == tkt)
            {
               string uid = StringFormat("mt5_%I64d_%I64u", AccountInfoInteger(ACCOUNT_LOGIN), tkt);
               if(MathAbs(curSl - g_snapSl[j]) > 0.000001)
               {
                  string pSl = StringFormat(
                     "{\"eventType\":\"MODIFY_SL\",\"originTradeUid\":\"%s\",\"brokerTicket\":\"%I64u\","
                     "\"symbol\":\"%s\",\"direction\":\"%s\",\"volume\":%.4f,\"openPrice\":%.5f,"
                     "\"stopLoss\":%.5f,\"takeProfit\":%.5f,\"isCopiedOrigin\":false,\"env\":\"%s\",\"fencingToken\":%d}",
                     uid, tkt, curSym, curDir, curVol, curOp,
                     curSl, curTp, InpExecutionEnv, g_fencingToken
                  );
                  PostJson("/api/agent/event", pSl);
               }
               if(MathAbs(curTp - g_snapTp[j]) > 0.000001)
               {
                  string pTp = StringFormat(
                     "{\"eventType\":\"MODIFY_TP\",\"originTradeUid\":\"%s\",\"brokerTicket\":\"%I64u\","
                     "\"symbol\":\"%s\",\"direction\":\"%s\",\"volume\":%.4f,\"openPrice\":%.5f,"
                     "\"stopLoss\":%.5f,\"takeProfit\":%.5f,\"isCopiedOrigin\":false,\"env\":\"%s\",\"fencingToken\":%d}",
                     uid, tkt, curSym, curDir, curVol, curOp,
                     curSl, curTp, InpExecutionEnv, g_fencingToken
                  );
                  PostJson("/api/agent/event", pTp);
               }
               break;
            }
         }
      }
   }

   ArrayResize(g_snapTickets, total);
   ArrayResize(g_snapSl, total);
   ArrayResize(g_snapTp, total);
   for(int k = 0; k < total; k++)
   {
      g_snapTickets[k] = currTickets[k];
      g_snapSl[k]      = currSl[k];
      g_snapTp[k]      = currTp[k];
   }
}

//+------------------------------------------------------------------+
void SendHeartbeat()
{
   if(g_isSyncing) return;
   g_isSyncing = true;

   double bal   = AccountInfoDouble(ACCOUNT_BALANCE);
   double eq    = AccountInfoDouble(ACCOUNT_EQUITY);
   double mUsed = AccountInfoDouble(ACCOUNT_MARGIN);
   double mFree = AccountInfoDouble(ACCOUNT_MARGIN_FREE);
   double mLvl  = AccountInfoDouble(ACCOUNT_MARGIN_LEVEL);
   double fpnl  = AccountInfoDouble(ACCOUNT_PROFIT);
   int    pos   = PositionsTotal();

   string posJson = "[";
   int added = 0;
   for(int i = 0; i < pos; i++)
   {
      ulong ticket = PositionGetTicket(i);
      if(PositionSelectByTicket(ticket))
      {
         string sym = PositionGetString(POSITION_SYMBOL);
         string dir = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY) ? "BUY" : "SELL";
         double vol = PositionGetDouble(POSITION_VOLUME);
         double op  = PositionGetDouble(POSITION_PRICE_OPEN);
         double sl  = PositionGetDouble(POSITION_SL);
         double tp  = PositionGetDouble(POSITION_TP);
         double prf = PositionGetDouble(POSITION_PROFIT);
         double swp = PositionGetDouble(POSITION_SWAP);
         long   mgc = PositionGetInteger(POSITION_MAGIC);
         string cmt = PositionGetString(POSITION_COMMENT);
         bool   isCopied = (mgc == InpCopiedMagic) || (StringFind(cmt, "TCC_") == 0);
         string originUid = "";
         if(StringFind(cmt, "TCC_") == 0 && StringLen(cmt) > 4)
            originUid = StringSubstr(cmt, 4);

         if(added > 0) posJson += ",";
         added++;
         if(StringLen(originUid) > 0)
         {
            posJson += StringFormat(
               "{\"ticket\":\"%I64u\",\"originTradeUid\":\"%s\",\"symbol\":\"%s\",\"direction\":\"%s\",\"volume\":%.4f,"
               "\"openPrice\":%.5f,\"stopLoss\":%.5f,\"takeProfit\":%.5f,\"profit\":%.2f,"
               "\"swap\":%.2f,\"isCopied\":%s}",
               ticket, originUid, sym, dir, vol, op, sl, tp, prf, swp, isCopied ? "true" : "false"
            );
         }
         else
         {
            posJson += StringFormat(
               "{\"ticket\":\"%I64u\",\"symbol\":\"%s\",\"direction\":\"%s\",\"volume\":%.4f,"
               "\"openPrice\":%.5f,\"stopLoss\":%.5f,\"takeProfit\":%.5f,\"profit\":%.2f,"
               "\"swap\":%.2f,\"isCopied\":%s}",
               ticket, sym, dir, vol, op, sl, tp, prf, swp, isCopied ? "true" : "false"
            );
         }
      }
   }
   posJson += "]";

   string payload = StringFormat(
      "{\"balance\":%.2f,\"equity\":%.2f,\"marginUsed\":%.2f,\"marginFree\":%.2f,"
      "\"marginLevel\":%.2f,\"floatingPnl\":%.2f,\"openPositionsCount\":%d,"
      "\"openPositions\":%s,\"env\":\"%s\"}",
      bal, eq, mUsed, mFree, mLvl, fpnl, pos, posJson, InpExecutionEnv
   );

   string response = PostJson("/api/agent/heartbeat", payload);
   if(StringLen(response) > 0)
   {
      if(StringFind(response, "\"authorizedToExecute\":true") >= 0)
         g_authorized = true;
      else if(StringFind(response, "\"authorizedToExecute\":false") >= 0)
         g_authorized = false;

      long parsedToken = (long)JsonExtractNumber(response, "fencingToken");
      if(parsedToken > 0)
         g_fencingToken = (int)parsedToken;

      if(g_authorized && StringFind(response, "\"pendingInstructions\":[{") >= 0)
      {
         ProcessPendingInstructions(response);
      }
   }

   g_isSyncing = false;
}

//+------------------------------------------------------------------+
bool WasCommandProcessed(long cmdId)
{
   if(cmdId <= 0) return false;
   for(int i = 0; i < ArraySize(g_recentCmdIds); i++)
   {
      if(g_recentCmdIds[i] == cmdId) return true;
   }
   return false;
}

void MarkCommandProcessed(long cmdId)
{
   if(cmdId <= 0) return;
   g_recentCmdIds[g_recentCmdIdx % 64] = cmdId;
   g_recentCmdIdx++;
}

//+------------------------------------------------------------------+
void ProcessPendingInstructions(const string &response)
{
   string arr = JsonExtractArray(response, "pendingInstructions");
   if(StringLen(arr) < 4) return;

   int len = StringLen(arr);
   int depth = 0;
   int objStart = -1;
   bool inStr = false;

   for(int i = 0; i < len; i++)
   {
      ushort ch = StringGetCharacter(arr, i);
      if(ch == '"' && (i == 0 || StringGetCharacter(arr, i - 1) != '\\'))
         inStr = !inStr;
      if(inStr) continue;

      if(ch == '{')
      {
         if(depth == 0) objStart = i;
         depth++;
      }
      else if(ch == '}')
      {
         depth--;
         if(depth == 0 && objStart >= 0)
         {
            string obj = StringSubstr(arr, objStart, i - objStart + 1);
            ExecuteInstructionObject(obj);
            objStart = -1;
         }
      }
   }
}

//+------------------------------------------------------------------+
double NormalizeVolumeForSymbol(const string sym, double rawVol)
{
   double minVol  = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double maxVol  = SymbolInfoDouble(sym, SYMBOL_VOLUME_MAX);
   double stepVol = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   if(minVol <= 0)  minVol  = 0.01;
   if(maxVol <= 0)  maxVol  = 100.0;
   if(stepVol <= 0) stepVol = 0.01;

   double clamped = MathMax(minVol, MathMin(maxVol, rawVol));
   double stepped = MathFloor((clamped + 1e-9) / stepVol) * stepVol;
   if(stepped < minVol) stepped = minVol;
   return NormalizeDouble(stepped, 2);
}

ulong FindCopiedPositionTicket(const string targetTicketStr, const string originUid, const string symbol)
{
   if(StringLen(targetTicketStr) > 0)
   {
      ulong explicitTkt = (ulong)StringToInteger(targetTicketStr);
      if(explicitTkt > 0 && PositionSelectByTicket(explicitTkt))
         return explicitTkt;
   }

   string expectedPrefix = "TCC_" + originUid;
   string trimmedCmt = StringSubstr(expectedPrefix, 0, MathMin(StringLen(expectedPrefix), 31));
   int total = PositionsTotal();
   for(int i = 0; i < total; i++)
   {
      ulong tkt = PositionGetTicket(i);
      if(!PositionSelectByTicket(tkt)) continue;
      string cmt = PositionGetString(POSITION_COMMENT);
      long   mgc = PositionGetInteger(POSITION_MAGIC);
      string sym = PositionGetString(POSITION_SYMBOL);
      if(cmt == trimmedCmt || cmt == expectedPrefix || (mgc == InpCopiedMagic && sym == symbol && StringFind(cmt, "TCC_") == 0))
         return tkt;
   }
   return 0;
}

//+------------------------------------------------------------------+
void ExecuteInstructionObject(const string &obj)
{
   long   cmdId      = (long)JsonExtractNumber(obj, "commandId");
   long   tradeId    = (long)JsonExtractNumber(obj, "tradeId");
   string action     = JsonExtractString(obj, "action");
   string originUid  = JsonExtractString(obj, "originTradeUid");
   string targetTkt  = JsonExtractString(obj, "targetTicket");
   string symbol     = JsonExtractString(obj, "symbol");
   string direction  = JsonExtractString(obj, "direction");
   double rawVolume  = JsonExtractNumber(obj, "volume");
   double rawSl      = JsonExtractNumber(obj, "stopLoss");
   double rawTp      = JsonExtractNumber(obj, "takeProfit");

   if(WasCommandProcessed(cmdId))
      return;
   MarkCommandProcessed(cmdId);

   if(StringLen(action) == 0) action = "OPEN";
   PrintFormat("TradeCommandCenterEA: Ejecutando instruccion #%I64d (%s) %s %s %.2f",
               cmdId, action, symbol, direction, rawVolume);

   bool   ok = false;
   ulong  resultTicket = 0;
   string errMsg = "";

   if(action == "OPEN")
   {
      if(!SymbolSelect(symbol, true))
      {
         errMsg = StringFormat("Simbolo no disponible en Market Watch: %s", symbol);
         SendAck(cmdId, tradeId, action, 0, "FAILED", errMsg);
         return;
      }

      int digits = (int)SymbolInfoInteger(symbol, SYMBOL_DIGITS);
      double vol = NormalizeVolumeForSymbol(symbol, rawVolume);
      double sl  = (rawSl > 0.0) ? NormalizeDouble(rawSl, digits) : 0.0;
      double tp  = (rawTp > 0.0) ? NormalizeDouble(rawTp, digits) : 0.0;

      string fullComment = "TCC_" + originUid;
      string cmt = StringSubstr(fullComment, 0, MathMin(StringLen(fullComment), 31));

      trade.SetExpertMagicNumber(InpCopiedMagic);
      trade.SetDeviationInPoints(InpSlippagePoints);
      trade.SetTypeFillingBySymbol(symbol);

      if(direction == "SELL")
         ok = trade.Sell(vol, symbol, 0.0, sl, tp, cmt);
      else
         ok = trade.Buy(vol, symbol, 0.0, sl, tp, cmt);

      uint retcode = trade.ResultRetcode();
      if(ok && (retcode == TRADE_RETCODE_DONE || retcode == TRADE_RETCODE_DONE_PARTIAL || retcode == TRADE_RETCODE_PLACED))
      {
         ulong dealTkt = trade.ResultDeal();
         if(dealTkt > 0 && HistoryDealSelect(dealTkt))
            resultTicket = (ulong)HistoryDealGetInteger(dealTkt, DEAL_POSITION_ID);
         if(resultTicket == 0)
            resultTicket = FindCopiedPositionTicket("", originUid, symbol);
         if(resultTicket == 0)
            resultTicket = trade.ResultOrder();

         PrintFormat("TradeCommandCenterEA OK: %s %s %.2f abierta -> Ticket=%I64u",
                     symbol, direction, vol, resultTicket);
         SendAck(cmdId, tradeId, "OPEN", resultTicket, "OPEN", "");
      }
      else
      {
         errMsg = StringFormat("Retcode %u: %s", retcode, trade.ResultRetcodeDescription());
         PrintFormat("TradeCommandCenterEA ERROR al abrir %s: %s", symbol, errMsg);
         SendAck(cmdId, tradeId, "OPEN", 0, "FAILED", errMsg);
      }
      return;
   }

   ulong posTkt = FindCopiedPositionTicket(targetTkt, originUid, symbol);
   if(posTkt == 0)
   {
      errMsg = StringFormat("Posicion Slave no encontrada para %s (%s)", originUid, targetTkt);
      PrintFormat("TradeCommandCenterEA WARN: %s", errMsg);
      SendAck(cmdId, tradeId, action, 0, "FAILED", errMsg);
      return;
   }

   if(action == "CLOSE")
   {
      trade.SetDeviationInPoints(InpSlippagePoints);
      ok = trade.PositionClose(posTkt, InpSlippagePoints);
      if(ok)
      {
         PrintFormat("TradeCommandCenterEA OK: Posicion %I64u cerrada", posTkt);
         SendAck(cmdId, tradeId, "CLOSE", posTkt, "ACKED", "");
      }
      else
      {
         errMsg = StringFormat("Close retcode %u: %s", trade.ResultRetcode(), trade.ResultRetcodeDescription());
         SendAck(cmdId, tradeId, "CLOSE", posTkt, "FAILED", errMsg);
      }
   }
   else if(action == "PARTIAL_CLOSE")
   {
      double vol = NormalizeVolumeForSymbol(symbol, rawVolume);
      ok = trade.PositionClosePartial(posTkt, vol, InpSlippagePoints);
      if(ok)
         SendAck(cmdId, tradeId, "PARTIAL_CLOSE", posTkt, "ACKED", "");
      else
         SendAck(cmdId, tradeId, "PARTIAL_CLOSE", posTkt, "FAILED",
                 StringFormat("Partial retcode %u: %s", trade.ResultRetcode(), trade.ResultRetcodeDescription()));
   }
   else if(action == "MODIFY")
   {
      if(PositionSelectByTicket(posTkt))
      {
         string posSym = PositionGetString(POSITION_SYMBOL);
         int    digits = (int)SymbolInfoInteger(posSym, SYMBOL_DIGITS);
         double sl = (rawSl > 0.0) ? NormalizeDouble(rawSl, digits) : 0.0;
         double tp = (rawTp > 0.0) ? NormalizeDouble(rawTp, digits) : 0.0;
         ok = trade.PositionModify(posTkt, sl, tp);
         if(ok || trade.ResultRetcode() == TRADE_RETCODE_NO_CHANGES)
            SendAck(cmdId, tradeId, "MODIFY", posTkt, "ACKED", "");
         else
            SendAck(cmdId, tradeId, "MODIFY", posTkt, "FAILED",
                    StringFormat("Modify retcode %u: %s", trade.ResultRetcode(), trade.ResultRetcodeDescription()));
      }
   }
}

//+------------------------------------------------------------------+
void SendAck(long cmdId, long tradeId, const string action, ulong brokerTicket, const string status, const string errorMessage)
{
   string safeErr = errorMessage;
   StringReplace(safeErr, "\"", "'");
   StringReplace(safeErr, "\\", "/");

   string payload = StringFormat(
      "{\"commandId\":%I64d,\"tradeId\":%I64d,\"action\":\"%s\","
      "\"brokerTicket\":\"%I64u\",\"status\":\"%s\",\"errorMessage\":\"%s\"}",
      cmdId, tradeId, action, brokerTicket, status, safeErr
   );
   PostJson("/api/agent/ack", payload);
}

//+------------------------------------------------------------------+
string JsonExtractArray(const string &json, const string key)
{
   string pattern = "\"" + key + "\":";
   int pos = StringFind(json, pattern);
   if(pos < 0) return "";
   int start = StringFind(json, "[", pos + StringLen(pattern));
   if(start < 0) return "";

   int depth = 0;
   bool inStr = false;
   int len = StringLen(json);
   for(int i = start; i < len; i++)
   {
      ushort ch = StringGetCharacter(json, i);
      if(ch == '"' && (i == 0 || StringGetCharacter(json, i - 1) != '\\'))
         inStr = !inStr;
      if(inStr) continue;
      if(ch == '[') depth++;
      else if(ch == ']')
      {
         depth--;
         if(depth == 0)
            return StringSubstr(json, start, i - start + 1);
      }
   }
   return "";
}

string JsonExtractString(const string &obj, const string key)
{
   string pattern = "\"" + key + "\":";
   int pos = StringFind(obj, pattern);
   if(pos < 0) return "";
   int valStart = pos + StringLen(pattern);
   int len = StringLen(obj);
   while(valStart < len && (StringGetCharacter(obj, valStart) == ' ' || StringGetCharacter(obj, valStart) == '\t'))
      valStart++;
   if(valStart >= len) return "";
   if(StringSubstr(obj, valStart, 4) == "null") return "";
   if(StringGetCharacter(obj, valStart) != '"') return "";
   int strStart = valStart + 1;
   int strEnd = strStart;
   while(strEnd < len)
   {
      if(StringGetCharacter(obj, strEnd) == '"' && StringGetCharacter(obj, strEnd - 1) != '\\')
         break;
      strEnd++;
   }
   return StringSubstr(obj, strStart, strEnd - strStart);
}

double JsonExtractNumber(const string &obj, const string key)
{
   string pattern = "\"" + key + "\":";
   int pos = StringFind(obj, pattern);
   if(pos < 0) return 0.0;
   int valStart = pos + StringLen(pattern);
   int len = StringLen(obj);
   while(valStart < len && (StringGetCharacter(obj, valStart) == ' ' || StringGetCharacter(obj, valStart) == '\t'))
      valStart++;
   if(valStart >= len) return 0.0;
   if(StringSubstr(obj, valStart, 4) == "null") return 0.0;

   int valEnd = valStart;
   while(valEnd < len)
   {
      ushort ch = StringGetCharacter(obj, valEnd);
      if(ch == ',' || ch == '}' || ch == ']' || ch == ' ' || ch == '\r' || ch == '\n')
         break;
      valEnd++;
   }
   string numStr = StringSubstr(obj, valStart, valEnd - valStart);
   return StringToDouble(numStr);
}

//+------------------------------------------------------------------+
string PostJson(const string path, const string jsonBody)
{
   string url = InpBackendUrl + path;
   string headers = "Content-Type: application/json\r\nX-Agent-Token: " + InpAgentToken + "\r\n";
   char post[], result[];
   string resHeaders;
   StringToCharArray(jsonBody, post, 0, WHOLE_ARRAY, CP_UTF8);
   int pSize = ArraySize(post);
   if(pSize > 0) ArrayResize(post, pSize - 1);

   int code = WebRequest("POST", url, headers, 4000, post, result, resHeaders);
   if(code == -1)
   {
      int err = GetLastError();
      PrintFormat("WebRequest error %d hacia %s -> Agregue %s en MT5: Herramientas > Opciones > Asesores Expertos > Permitir WebRequest",
                  err, url, InpBackendUrl);
      return "";
   }
   string body = CharArrayToString(result, 0, WHOLE_ARRAY, CP_UTF8);
   if(code == 301 || code == 302 || StringFind(body, "<html") >= 0 || StringFind(body, "__cookie_check") >= 0)
   {
      PrintFormat("ERROR HTTP %d desde %s: El proxy privado de AI Studio intercepto la peticion (HTML). Despliegue la app a Cloud Run publico en AI Studio o ejecute el servidor local en http://127.0.0.1:3000.", code, path);
      return "";
   }
   if(code >= 400)
   {
      PrintFormat("HTTP %d desde %s: %s", code, path, body);
   }
   return body;
}
