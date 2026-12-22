# Poe2BP — Path of Exile 2 Desktop Build Planner & AI Consultant

Aplicativo **Desktop Windows auto-atualizável** e planejador interativo de builds para **Path of Exile 2** (*1.0 — Conquerors of Wraeclast*), alimentado pela matemática determinística real do **`poe2brain` (Headless Path of Building 2 LuaJIT + SQLite FTS5 1.0)** e por um **Consultor de Build com IA (Gemini BYOK)** de baixíssimo consumo de tokens.

> **Licença & Créditos (`GPL-3.0-only`):**  
> Based on poe2brain by lifan-builds (https://github.com/lifan-builds/poe2brain)  
> Distribuído sob a licença **GNU General Public License v3.0 only (`GPL-3.0-only`)** — consulte [LICENSE](LICENSE) e [ATTRIBUTION.md](ATTRIBUTION.md).  
> *Estritamente fora do jogo (conformidade total com os Termos de Uso da GGG: zero `POESESSID`, zero leitura de memória, zero OCR ou automação de cliques).*

## Funcionalidades Principais

- **Motor Determinístico Headless PoB2 (`poe2brain v0.10.0`):** Calcula stats brutos vs. sustentáveis para todas as 10 classes e 27 Ascendancies do PoE 2 `1.0`, auditando Charms/buffs inflados, recompensas permanentes de campanha pendentes, gargalos de Spirit, margens de atributo e alertas mecânicos do patch `1.0.0` / `1.0.0c`.
- **Perfis Duplos (`Clear / Mapas` vs. `Single-Target / Pinnacle Boss`):** Mantém slots independentes sincronizados no daemon PoB2 para comparar instantaneamente o desempenho da sua skill de limpeza de mapas contra sua rotação real em chefes Pinnacle.
- **Skill Tree Interativa em Canvas (4.998 nós oficiais 1.0):** Rankings exatos de passivas (`Foco DPS`, `Foco Sobrevivência EHP` e `Melhores Anoints`) calculados no PoB2 com rota pontilhada real no grafo.
- **Gemas, Simulador `Ctrl+C` & Trade2:** Contribuição percentual medida de cada suporte equipado, Top 3 swaps testados no PoB2, avaliação de qualquer item copiado do jogo (`Ctrl+C`) antes de comprar e curadoria Top-K do Trade oficial + Regex (`<= 50` chars) de Waystones seguras.
- **Consultor IA (Gemini BYOK — Interactions API):** Cole sua `GEMINI_API_KEY` gratuita do Google AI Studio (`%LOCALAPPDATA%\Poe2BP\user_config.json`) para conversar com um consultor que aciona 5 ferramentas reais no PoB2 (`gemini-4-hydrogen` / `gemini-3.5-flash-lite` / `gemini-4-argon` / `gemini-4-carbon`) e atualiza toda a interface ao vivo. 100% do app funciona offline/sem chave.
- **Mini-Launcher Nativo (`Poe2BP-Launcher.exe`):** Executável único (~3–5 MB) que isola `uv`, Python 3.12, cache do PoB2 e código em `%LOCALAPPDATA%\Poe2BP\` com auto-update rápido via GitHub preservando suas chaves e builds salvas.

## Como executar em modo desenvolvimento

Com [`uv`](https://docs.astral.sh/uv/) instalado no Windows (Python 3.12+):

```powershell
cd C:\Users\amizael\Documents\repositorios\Poe2BP
uv sync
uv run python -m backend.main
```

Para compilar localmente o Mini-Launcher auto-atualizável (`Poe2BP-Launcher.exe`, usando o `csc.exe` nativo do Windows, sem instalar SDK externo):

```powershell
powershell -ExecutionPolicy Bypass -File launcher/build_launcher.ps1
```

Para rodar a suíte automatizada completa das 4 etapas (Motor Desktop + Perfis Duplos/Tree/Trade + Consultor Gemini BYOK + Clean-Room Launcher):

```powershell
uv run pytest -s tests/test_stage1.py tests/test_stage2.py tests/test_stage3.py tests/test_stage4.py
```

Para modo estático/offline apenas no navegador (fallback heurístico `engine.js`):

```powershell
npx http-server -p 5173 -c-1
```
