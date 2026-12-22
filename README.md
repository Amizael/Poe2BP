# Poe2BP — Path of Exile 2 Desktop Build Planner & AI Consultant

Aplicativo **Desktop Windows auto-atualizável** e planejador interativo de builds para **Path of Exile 2** (*1.0 — Conquerors of Wraeclast*), alimentado pela matemática determinística real do **`poe2brain` (Headless Path of Building 2 LuaJIT + SQLite FTS5 1.0)** e por um **Consultor de Build com IA (Gemini BYOK)** redimensionável com controle em tempo real de uso e cota restante.

> **Licença & Créditos (`GPL-3.0-only`):**  
> Based on poe2brain by lifan-builds (https://github.com/lifan-builds/poe2brain)  
> Distribuído sob a licença **GNU General Public License v3.0 only (`GPL-3.0-only`)** — consulte [LICENSE](LICENSE) e [ATTRIBUTION.md](ATTRIBUTION.md).  
> *Estritamente fora do jogo (conformidade total com os Termos de Uso da GGG: zero `POESESSID`, zero leitura de memória, zero OCR ou automação de cliques).*

## Funcionalidades Principais

- **Resumo & Diagnóstico Direto ao Ponto (`poe2brain v0.10.0`):** Calcula stats brutos vs. sustentáveis para todas as 10 classes e 27 Ascendancies do PoE 2 `1.0`, exibindo diagnóstico claro de sobrevivência, resistências, sustento de mana/Spirit e as **Top 3 prioridades imediatas** explicadas em português.
- **Inteligência `Clear (Mapas)` vs. `Single-Target (Boss)`:** Auto-detecta skills distintas de limpeza de mapas e de alvo único, protegendo suportes de cobertura/área no perfil de Clear e focando trocas de dano máximo no perfil de Pinnacle Boss.
- **Upgrades Explicados & Links Verificados do Trade2:** Mostra o que melhorar gratuitamente agora (gemas, passivas e quests pendentes) e quais peças comprar no Trade2 oficial (com *por quê* trocar, quais status buscar, links curtos verificados e Regex `<= 50` chars para Waystones).
- **Equipamento Claro e Legível:** Agrupa defesas, vida, resistências, bônus ofensivos e modificadores de cada peça com diagnóstico individualizado para a build ativa.
- **Skill Tree Interativa em Canvas (4.998 nós oficiais 1.0):** Rankings exatos de passivas (`Foco DPS`, `Sobrevivência EHP` e `Melhores Anoints`) calculados no PoB2 com rota pontilhada real no grafo.
- **Consultor IA Redimensionável (Gemini BYOK — Interactions API):** Painel lateral ajustável por arraste ou botões rápidos, com **medidor de uso e cota restante** (consultas e tokens por minuto/dia) e 5 ferramentas conectadas ao PoB2 ao vivo. 100% do app funciona sem chave configurada.
- **Mini-Launcher Nativo (`Poe2BP-Launcher.exe`):** Executável único (~31 KB) que isola `uv`, Python 3.12, cache do PoB2 e código em `%LOCALAPPDATA%\Poe2BP\` com auto-update rápido via GitHub preservando suas chaves e builds salvas.

## Como instalar e usar (Usuário Final — Windows)

1. Baixe o **`Poe2BP-Launcher.exe`** na aba **Releases** do repositório.
2. Execute o `Poe2BP-Launcher.exe`: na 1ª abertura ele configura automaticamente o ambiente isolado em `%LOCALAPPDATA%\Poe2BP\` (sem exigir Python global nem permissão de Administrador) e abre a janela Desktop.

## Como executar em modo desenvolvimento

Com [`uv`](https://docs.astral.sh/uv/) instalado no Windows (Python 3.12+):

```powershell
cd Poe2BP
uv sync
uv run python -m backend.main
```

Para compilar localmente o Mini-Launcher auto-atualizável (`Poe2BP-Launcher.exe`, usando o `csc.exe` nativo do Windows):

```powershell
powershell -ExecutionPolicy Bypass -File launcher/build_launcher.ps1
```

Para rodar a suíte automatizada completa de validação:

```powershell
uv run pytest -s
```

Para modo estático/offline apenas no navegador:

```powershell
npx http-server -p 5173 -c-1
```
