import {GoogleGenAI} from '@google/genai';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      'User-Agent': 'aistudio-build',
    },
  },
});

export type AnalysisMode =
  | 'DAILY_REVIEW'
  | 'WEEKLY_REVIEW'
  | 'MONTHLY_REVIEW'
  | 'PERFORMANCE_COACH'
  | 'RISK_INTELLIGENCE'
  | 'QA';

export interface AnalystContext {
  periodLabel: string;
  language?: 'es' | 'en';
  accounts: Array<{
    id: number;
    customName: string;
    broker: string;
    accountType: string;
    balance: number;
    equity: number;
    dailyPnl: number;
    currentDrawdownPct: number;
  }>;
  analytics: unknown;
  strategies?: Array<{
    name: string;
    targetRiskReward: number;
    preferredSymbols: string;
    preferredTimeframes: string;
  }>;
  emotionalLogs?: Array<{
    emotionBefore: string;
    emotionAfter: string;
    confidenceLevel: number;
    focusLevel: number;
    stressLevel: number;
    impulsivityLevel: number;
    entryReason: string;
    loggedAt: string;
  }>;
  riskEventsCount: number;
  sampleTrades: Array<{
    originTradeUid: string;
    brokerTicket: string;
    accountId: number;
    symbol: string;
    direction: string;
    volume: number;
    profit: number;
    copyStatus: string;
    strategyTag?: string;
    timeframe?: string;
    riskMoney?: number | null;
    riskPct?: number | null;
    durationMinutes?: number | null;
    emotionBefore?: string;
    emotionAfter?: string;
    ruleFollowed?: boolean;
    openedAt: string;
    closedAt: string | null;
  }>;
}

export async function runAiTradingAnalysis(params: {
  mode: AnalysisMode;
  question?: string;
  context: AnalystContext;
}): Promise<string> {
  const {mode, question, context} = params;
  const isEn = context.language === 'en';

  const systemInstruction = [
    isEn
      ? 'You are the AI Trading Analyst module of Trade Command Center MT5.'
      : 'Eres el módulo AI Trading Analyst de Trade Command Center MT5.',
    isEn ? 'STRICT RULES:' : 'REGLAS ESTRICTAS:',
    isEn
      ? '1. Use EXCLUSIVELY the real data provided in the JSON context from PostgreSQL.'
      : '1. Usa EXCLUSIVAMENTE los datos reales proporcionados en el JSON de contexto desde PostgreSQL.',
    isEn
      ? '2. NEVER invent trades, metrics, account names, or percentages. If sample size is insufficient, say so explicitly.'
      : '2. NUNCA inventes operaciones, cifras, cuentas ni porcentajes. Si no hay suficientes datos cerrados o registros, indícalo explícitamente.',
    isEn
      ? '3. Always cite the analyzed period and real identifiers (originTradeUid / brokerTicket / account customName).'
      : '3. Cita siempre el período analizado y los identificadores reales (originTradeUid / brokerTicket / customName de cuenta) que respaldan tus conclusiones.',
    isEn
      ? '4. Evaluate win/loss patterns, best trading hours, best/worst instruments, overtrading, post-loss lot increases, out-of-strategy trades, Risk/Reward, consistency, and cross-account comparison.'
      : '4. Analiza patrones de pérdidas/ganancias, horarios más rentables, instrumentos líderes/deficitarios, sobreoperación, aumento de lotaje tras pérdidas, operaciones fuera de estrategia, relación R:R, consistencia y comparación entre cuentas.',
    isEn
      ? '5. You are strictly read-only: NEVER claim you executed a trade or changed risk limits.'
      : '5. Eres estrictamente de solo lectura: NUNCA ejecutes operaciones ni modifiques parámetros de riesgo.',
    isEn
      ? '6. Respond in crisp, structured English.'
      : '6. Responde en español profesional, estructurado, directo y orientado a gestión cuantitativa.',
  ].join('\n');

  const modePrompts: Record<AnalysisMode, string> = isEn
    ? {
        DAILY_REVIEW:
          'Generate a Daily Review covering today PnL, standout trades, risk rule adherence, emotional state, and copier execution.',
        WEEKLY_REVIEW:
          'Generate a Weekly Review analyzing consistency, Master/Slave execution parity, strategy metrics, and drawdown trajectory.',
        MONTHLY_REVIEW:
          'Generate an executive Monthly Review with Profit Factor, Expectancy, R:R, Sharpe/Sortino, top/worst symbols, and month-over-month comparison.',
        PERFORMANCE_COACH:
          'Act as Performance Coach: detect behavioral patterns, post-loss lot escalation, overtrading days, out-of-strategy setups, and emotional triggers.',
        RISK_INTELLIGENCE:
          'Act as Risk Intelligence: evaluate risk concentration, rule violations, risk locks, drawdown exposure, and capital preservation.',
        QA: `Answer accurately using only the stored PostgreSQL data: "${question || 'Summarize the performance of my accounts.'}"`,
      }
    : {
        DAILY_REVIEW:
          'Genera un Daily Review estructurado con resultados del día, operaciones destacadas, cumplimiento de límites de riesgo, estado emocional e incidencias de copiado.',
        WEEKLY_REVIEW:
          'Genera un Weekly Review analizando consistencia semanal, paridad Master/Slave, estrategias, horarios rentables y evolución de drawdown.',
        MONTHLY_REVIEW:
          'Genera un Monthly Review ejecutivo con Profit Factor, Expectancy, R:R, Sharpe/Sortino, mejores y peores instrumentos y comparación mensual.',
        PERFORMANCE_COACH:
          'Actúa como Performance Coach: detecta patrones de comportamiento, aumento de lotaje tras pérdidas, sobreoperación, trades fuera de estrategia y gatillos emocionales.',
        RISK_INTELLIGENCE:
          'Actúa como Risk Intelligence: evalúa concentración de riesgo, incumplimientos de gestión de riesgo, bloqueos de riesgo y desviaciones frente a límites.',
        QA: `Responde con precisión cuantitativa usando solo los datos reales almacenados: "${question || 'Resume el estado general de mis cuentas.'}"`,
      };

  const prompt = `${modePrompts[mode]}\n\nCONTEXTO ESTRUCTURADO REAL (PostgreSQL):\n${JSON.stringify(context, null, 2)}`;

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
    },
  });

  return response.text ?? (isEn ? 'Unable to generate analysis right now.' : 'No se pudo generar el análisis en este momento.');
}

export async function runAiCoachChat(params: {
  message: string;
  horizon: 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'SESSION';
  history: Array<{role: 'user' | 'coach'; text: string}>;
  context: AnalystContext;
}): Promise<string> {
  const {message, horizon, history, context} = params;
  const isEn = context.language === 'en';

  const systemInstruction = [
    isEn
      ? 'You are the interactive AI Trading Coach for Trade Command Center MT5.'
      : 'Eres el AI Coach interactivo de Trade Command Center MT5.',
    isEn ? 'COACHING PRINCIPLES:' : 'PRINCIPIOS DE COACHING:',
    isEn
      ? '1. Ground EVERY insight exclusively in the real PostgreSQL context provided (trades, strategies, emotional logs, behavioralDiagnostics, analytics). Never fabricate data or draw conclusions when data is insufficient.'
      : '1. Basa CADA evaluación exclusivamente en el contexto real de PostgreSQL (operaciones, estrategias, registros emocionales, behavioralDiagnostics y analítica). Nunca inventes datos ni concluyas sin datos suficientes.',
    isEn
      ? '2. Explicitly distinguish between EXECUTION PROCESS vs FINANCIAL OUTCOME: differentiate a GOOD trade that ended in a loss (followed strategy & SL rules) from a BAD trade that ended in a win (broke risk/strategy rules, oversized lot after loss, impulsive entry).'
      : '2. Diferencia explícitamente entre PROCESO DE EJECUCIÓN y RESULTADO FINANCIERO: distingue una BUENA operación que terminó en pérdida (siguió reglas, estrategia y Stop Loss) de una MALA operación que terminó en ganancia (rompió reglas, aumentó lotaje tras pérdida o fue impulsiva).',
    isEn
      ? '3. Identify discipline errors, repetitive behaviors, rule adherence gaps, and emotional correlations, and give concrete actionable recommendations.'
      : '3. Identifica errores de disciplina, comportamientos repetitivos, cumplimiento de reglas personales y correlaciones emocionales, entregando recomendaciones accionables.',
    isEn
      ? '4. Never execute trades or modify risk settings.'
      : '4. Nunca ejecutes operaciones ni modifiques parámetros de riesgo.',
  ].join('\n');

  const recentHistory = history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Trader' : 'AI Coach'}: ${m.text}`)
    .join('\n');

  const prompt = [
    `Evaluation Horizon: ${horizon}`,
    recentHistory ? `Conversation so far:\n${recentHistory}` : '',
    `Trader message: "${message}"`,
    `\nREAL POSTGRESQL DATA CONTEXT:\n${JSON.stringify(context, null, 2)}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: prompt,
    config: {
      systemInstruction,
    },
  });

  return response.text ?? (isEn ? 'No coaching response generated.' : 'No se pudo generar la evaluación del AI Coach.');
}
