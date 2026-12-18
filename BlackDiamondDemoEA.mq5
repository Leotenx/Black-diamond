//+------------------------------------------------------------------+
//| BlackDiamondDemoEA.mq5                                           |
//| Recebe sinais BLACK DIAMOND do site via WebRequest (HTTPS) e      |
//| abre operações SÓ em conta DEMO por defeito. Sem credenciais     |
//| no código: o URL é público e a conta é a que estiver no MT5.     |
//| Lote fixo pequeno configurável, SL/TP do sinal, parcial 1/3 no   |
//| TP1 + breakeven, parcial 1/3 no TP2 + stop protegido no TP1,     |
//| resto até TP3. Magic number próprio.                             |
//| AVISO: demo primeiro. Resultados passados não garantem futuro.   |
//+------------------------------------------------------------------+
#property strict
#property version   "1.00"
#property description "BLACK DIAMOND demo EA - sinais do site via WebRequest"

#include <Trade/Trade.mqh>

input string InpSiteUrl        = "https://black-diamond-m3ln.onrender.com/api/market";
input string InpAsset          = "XAUUSD";   // XAUUSD ou BTCUSD (sinal do site)
input string InpTimeframe      = "1h";       // 30m, 1h ou 4h
input double InpLot            = 0.01;       // lote fixo pequeno
input long   InpMagic          = 260101;     // magic number
input int    InpMinConfidence  = 62;         // confiança mínima do sinal
input int    InpPollSeconds    = 30;         // segundos entre consultas ao site
input double InpMaxSpreadPts   = 0;          // 0 = sem limite; senão spread máx. em pontos
input bool   InpAllowReal      = false;      // false = SÓ demo (recomendado)
input bool   InpPartials       = true;       // parciais TP1/TP2 + BE/protegido

CTrade trade;
string g_lastSignalId = "";
double g_tp1 = 0, g_tp2 = 0, g_entry = 0;
bool   g_tp1Done = false, g_tp2Done = false;
double g_initialVolume = 0;

//--- Extrai número depois de "chave": a partir de pos
double JsonNumber(const string json, const string key, int fromPos)
{
   int p = StringFind(json, "\"" + key + "\":", fromPos);
   if(p < 0) return 0;
   p += StringLen(key) + 3;
   return StringToDouble(StringSubstr(json, p, 24));
}
string JsonString(const string json, const string key, int fromPos)
{
   int p = StringFind(json, "\"" + key + "\":\"", fromPos);
   if(p < 0) return "";
   p += StringLen(key) + 4;
   int e = StringFind(json, "\"", p);
   if(e < 0) return "";
   return StringSubstr(json, p, e - p);
}

bool IsDemoAccount()
{
   return (ENUM_ACCOUNT_TRADE_MODE)AccountInfoInteger(ACCOUNT_TRADE_MODE)
          == ACCOUNT_TRADE_MODE_DEMO;
}

bool HasOurPosition()
{
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetInteger(POSITION_MAGIC) == InpMagic &&
         PositionGetString(POSITION_SYMBOL) == _Symbol)
         return true;
   }
   return false;
}

void ManagePosition()
{
   if(!InpPartials || g_tp1 <= 0) return;
   for(int i = PositionsTotal() - 1; i >= 0; i--)
   {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0) continue;
      if(PositionGetInteger(POSITION_MAGIC) != InpMagic ||
         PositionGetString(POSITION_SYMBOL) != _Symbol) continue;
      long type = PositionGetInteger(POSITION_TYPE);
      double vol = PositionGetDouble(POSITION_VOLUME);
      double bid = SymbolInfoDouble(_Symbol, SYMBOL_BID);
      double ask = SymbolInfoDouble(_Symbol, SYMBOL_ASK);
      double price = (type == POSITION_TYPE_BUY) ? bid : ask;
      bool hitTp1 = (type == POSITION_TYPE_BUY) ? price >= g_tp1 : price <= g_tp1;
      bool hitTp2 = (type == POSITION_TYPE_BUY) ? price >= g_tp2 : price <= g_tp2;
      double step = SymbolInfoDouble(_Symbol, SYMBOL_VOLUME_STEP);
      if(step <= 0) step = 0.01;
      if(hitTp2 && !g_tp2Done && vol > step * 1.5)
      {
         double closeVol = MathFloor((g_initialVolume / 3.0) / step) * step;
         if(closeVol >= step && closeVol < vol)
            trade.PositionClosePartial(ticket, closeVol);
         trade.PositionModify(ticket, g_tp1, PositionGetDouble(POSITION_TP));
         g_tp2Done = true; g_tp1Done = true;
         Print("BLACK DIAMOND: TP2 parcial + stop protegido no TP1");
      }
      else if(hitTp1 && !g_tp1Done && vol > step * 1.5)
      {
         double closeVol = MathFloor((g_initialVolume / 3.0) / step) * step;
         if(closeVol >= step && closeVol < vol)
            trade.PositionClosePartial(ticket, closeVol);
         trade.PositionModify(ticket, g_entry, PositionGetDouble(POSITION_TP));
         g_tp1Done = true;
         Print("BLACK DIAMOND: TP1 parcial + breakeven");
      }
   }
}

void PollSite()
{
   if(HasOurPosition()) return; // uma operação de cada vez neste gráfico
   char post[], result[];
   string headers = "Accept: application/json\r\n";
   string resultHeaders;
   ResetLastError();
   int code = WebRequest("GET", InpSiteUrl, headers, 8000, post, result, resultHeaders);
   if(code != 200)
   {
      Print("BLACK DIAMOND: WebRequest falhou (código ", code, ", erro ", GetLastError(),
            "). Confirma Ferramentas > Opções > Expert Advisors > permitir WebRequest para o URL do site.");
      return;
   }
   string json = CharArrayToString(result);
   // Procura o bloco do ativo+timeframe pedidos.
   int pos = 0;
   while(true)
   {
      int a = StringFind(json, "\"asset\":\"" + InpAsset + "\"", pos);
      if(a < 0) return;
      string tf = JsonString(json, "timeframe", a);
      if(tf == InpTimeframe)
      {
         string id = JsonString(json, "id", MathMax(0, a - 80));
         string dir = JsonString(json, "direction", a);
         double entry = JsonNumber(json, "entry", a);
         double sl = JsonNumber(json, "stopLoss", a);
         double tp1 = JsonNumber(json, "takeProfit1", a);
         double tp2 = JsonNumber(json, "takeProfit2", a);
         double tp3 = JsonNumber(json, "takeProfit3", a);
         double conf = JsonNumber(json, "confidenceScore", a);
         if(id == "" || id == g_lastSignalId) return;
         if(conf < InpMinConfidence) { g_lastSignalId = id; return; }
         if(entry <= 0 || sl <= 0 || tp3 <= 0) return;
         if(InpMaxSpreadPts > 0 &&
            SymbolInfoInteger(_Symbol, SYMBOL_SPREAD) > InpMaxSpreadPts)
         { Print("BLACK DIAMOND: spread acima do limite, não abro."); return; }
         trade.SetExpertMagicNumber(InpMagic);
         trade.SetDeviationInPoints(30);
         bool ok = (dir == "BUY")
            ? trade.Buy(InpLot, _Symbol, 0, sl, tp3, "BLACK DIAMOND " + id)
            : trade.Sell(InpLot, _Symbol, 0, sl, tp3, "BLACK DIAMOND " + id);
         if(ok)
         {
            g_lastSignalId = id; g_entry = entry; g_tp1 = tp1; g_tp2 = tp2;
            g_tp1Done = false; g_tp2Done = false; g_initialVolume = InpLot;
            Print("BLACK DIAMOND: operação demo aberta ", dir, " ", _Symbol,
                  " lote ", InpLot, " SL ", sl, " TP3 ", tp3, " conf ", conf);
         }
         else
            Print("BLACK DIAMOND: abertura falhou: ", trade.ResultRetcodeDescription());
         return;
      }
      pos = a + 10;
   }
}

int OnInit()
{
   if(!InpAllowReal && !IsDemoAccount())
   {
      Alert("BLACK DIAMOND EA: conta NÃO é demo e InpAllowReal=false. EA parado por segurança.");
      return INIT_FAILED;
   }
   if(InpLot <= 0) return INIT_PARAMETERS_INCORRECT;
   EventSetTimer(MathMax(10, InpPollSeconds));
   Print("BLACK DIAMOND EA ativo em ", _Symbol, " (", IsDemoAccount() ? "DEMO" : "REAL autorizada",
         ", lote ", InpLot, ", magic ", InpMagic, ")");
   return INIT_SUCCEEDED;
}

void OnDeinit(const int reason) { EventKillTimer(); }
void OnTimer() { ManagePosition(); PollSite(); }
void OnTick()  { ManagePosition(); }
//+------------------------------------------------------------------+
