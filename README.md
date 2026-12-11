# OPERATION HORIZON

Jogo 3D de combate aéreo arcade no navegador inspirado em *Ace Combat 7*, construído com **Three.js**, **TypeScript**, **Vite** e **Web Audio API**.

---

## Principais Recursos

- **Física de Voo Arcade via Quaternions**: controle suave de pitch, roll, yaw, aceleração/freio, gravidade em subidas/mergulhos, mecânica de **STALL** com perda de sustentação e recuperação, além de rastros de ponta de asa (*wingtip trails*) em curvas.
- **Hangar 3D & Menu `STANDBY`**: hangar metálico escuro com iluminação dramática, câmera 3/4 frontal, UI holográfica flutuante sem cards opacos, navegação por teclado (`W/S`, `Enter`) ou mouse e ficha técnica em tempo real de aeronaves e armamentos.
- **Aeronaves & Mísseis 3D Acoplados (`.glb`)**:
  - **Douglas A-26 Invader** (bimotor pesado, hélices reais girando, suporte a 2 ou 4 pilones sob as asas);
  - **Caça Soviético WWII** (caça ágil monomotor, hélice frontal girando, suporte a 2 pilones sob as asas);
  - Mísseis reais **AIM-9 Sidewinder** (`MSL`) e **AIM-120 AMRAAM** (`2AAM` / `4AAM` multi-lock).
- **Combate Ar-Ar e Ar-Terra (`TGT`)**:
  - 4 caças inimigos com IA tática (patrulha, interceptação, perseguição com *banking*, manobras evasivas e disparo de mísseis guiados);
  - Base aérea militar completa no vale (pista com balizamento, hangares, torre ATC, silos de combustível, galpões com colisão 3D) + 6 alvos `TGT` (bunkers, radares rotativos e baterias SAM);
  - Contramedidas (**Flares**), metralhadora **M134** e explosões multi-camada com onda de choque, clarão dinâmico e fumaça escura.
- **HUD Aeronáutico Unificado (Estilo AC7)**:
  - Paleta semântica (`#42DDF5`, `#00DCA0`, `#F3C66A`, `#FF5478`), tipografia `Oxanium` / `Rajdhani` / `Share Tech Mono`;
  - Retícula vetorial SVG com brilho em 2 camadas, Flight Path Vector (`-o-`), fita de bússola, pentágonos `SPD` / `ALT`, radar quadrado tático com `N/E/S/W` rotativos, silhueta SVG de dano e alertas priorizados com direção do míssil inimigo.
- **Áudio Espacial & Aviônicos de Cabine**:
  - Motor em loop sem emendas (`engine_loop.ogg`) com pitch dinâmico (`0.75–1.45`) e filtro passa-baixa (`800Hz–4000Hz`), além de `THREE.PositionalAudio` nos caças inimigos;
  - Metralhadora M134 em loop contínuo, som de lançamento modulado pela velocidade, explosões reais, alerta RWR acelerando por proximidade, vozes de rádio de cabine priorizadas e trilha sonora dedicada para Hangar e Combate.

---

## Controles

| Ação | Teclado / Mouse |
| :--- | :--- |
| **Pitch (Inclinar)** | `W` / `S` ou `↑` / `↓` |
| **Roll (Rolagem)** | `A` / `D` ou `←` / `→` |
| **Yaw (Leme)** | `Q` / `E` |
| **Acelerar / Frear** | `Shift` / `Ctrl` ou `Scroll do Mouse` |
| **Metralhadora M134** | `Clique Esquerdo` ou `Espaço` |
| **Disparar Míssil** | `Clique Direito`, `F` ou `Enter` |
| **Trocar de Alvo (mais próximo da mira)** | `R`, `C`, `Tab` ou `Botão do Meio` |
| **Soltar Flares (Contramedida)** | `X` ou `G` |
| **Mutar / Ativar Música (BGM)** | `M` |
| **Pausar / Retomar** | `Esc` |

---

## Estrutura do Projeto

```text
operation-horizon/
├── docs/                  # Especificações técnicas e guias de estilo
├── public/
│   ├── audio/             # SFX, vozes de cabine (.ogg) e trilhas (music/*.mp3)
│   └── models/
│       ├── aircraft/      # Aeronaves (.glb)
│       ├── weapons/       # Mísseis AIM-9 e AIM-120 (.glb)
│       ├── targets/       # Alvos terrestres (.glb)
│       └── environment/   # Terreno PBR, vegetação e rochas
├── scripts/               # Scripts utilitários (processamento de áudio / GLB)
├── src/
│   ├── core/              # GameEngine, AssetManager, InputManager, AudioManager
│   ├── entities/          # Entity, PlayerJet, EnemyJet, GroundTarget, Missile
│   ├── levels/            # Level01 (céu físico, nuvens, base militar, relevo PBR)
│   ├── systems/           # WeaponSystem, CollisionSystem, ParticleSystem, MissionManager
│   └── ui/                # HUDController, MenuController
├── index.html
├── package.json
└── tsconfig.json
```

---

## Como Executar

Pré-requisitos: **Node.js 18+**.

```bash
# Instalar dependências
npm install

# Iniciar servidor de desenvolvimento
npm run dev

# Verificar tipos TypeScript e gerar build de produção
npm run build
```

---

## Stack Tecnológica

- **Three.js** (`GLTFLoader`, `Sky`, `PMREMGenerator`, `EffectComposer`, `UnrealBloomPass`, `ShaderPass`, `PositionalAudio`)
- **TypeScript** (strict mode)
- **Vite**
- **Web Audio API** + **HTML5 / CSS3 / SVG / Canvas 2D**
