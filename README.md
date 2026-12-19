# Poe2BP — Path of Exile 2 Build Planner & Analyzer

Aplicação web interativa de **análise, planejamento e estudo de builds** para **Path of Exile 2** (*1.0 — Conquerors of Wraeclast*), com motor de importação nativa de códigos do **Path of Building 2 (PoB2)** e grafo completo da **Skill Tree oficial (4.998 nós)**.

## Funcionalidades

- **Importador Universal PoB2 (`DecompressionStream` no navegador):** Cole qualquer código exportado do *Path of Building 2*, *poe.ninja* ou *Mobalytics* para decodificar XML, atributos, itens, encantamentos *Bonded* de runas, skills/supports e todos os IDs da árvore de passivas instantaneamente.
- **Skill Tree Interativa em Canvas (4.998 nós oficiais 1.0):**
  - Pan, zoom no cursor, busca instantânea por nome/modificador, alternância de ilha de Ascendência e planejamento de nós com clique.
  - **Algoritmo "Upar a seguir" (BFS no grafo real):** Varre todos os notáveis alcançáveis em até 4 pontos a partir dos seus nós atuais, ranqueia por eficiência para a sua build e desenha a rota pontilhada ao clicar.
- **Diagnóstico Automático & Plano de Ação:** Avalia resistências, EHP, Max Hit por elemento, recompensas de campanha faltantes, sinergias específicas (ex.: *Hollow Palm Technique*, *Way of the Stonefist*, *Subterfuge Mask*, *Resonance*) e conflitos de árvore.
- **Comparação com Builds Semelhantes & Meta:** Cruza seus números, keystones e notáveis com variantes do *poe.ninja*, *Mobalytics* e *Maxroll* (Campanha/Early Maps, Endgame CI + *Runic Meridians* e alternativas).
- **Roteiro de Progressão & Filtros de Trade:** Fases de evolução por orçamento + buscas recomendadas para o Trade oficial do PoE 2.
- **Simulador de Upgrade:** Teste trocas de itens (com presets rápidos de Peitoral Híbrido e Cinto) e veja o delta de DPS estimado, Vida, Resistências e bônus de *Hollow Palm*.
- **Documentação PoE2DB & Patch Notes (1.0 → 1.0.0c):** Explicações mecânicas detalhadas e impacto das notas de atualização na sua progressão.

## Como executar localmente

Não requer dependências externas nem etapa de build. Você pode abrir `index.html` diretamente no navegador ou subir um servidor local:

```powershell
cd C:\Users\amizael\Documents\repositorios\Poe2BP
npx http-server -p 5173 -c-1
```

Depois acesse `http://127.0.0.1:5173`.
