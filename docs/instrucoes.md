# Ace Web 3D — Protótipo de Combate Aéreo (Three.js + TypeScript)

Protótipo modular de jogo de combate aéreo arcade em 3D inspirado na franquia *Ace Combat*, desenvolvido com **Three.js**, **TypeScript** e **Vite**, com suporte a combate Ar-Ar, Ar-Terra (`TGT`), HUD projetado em 2D e carregamento de modelos `.glb`.

---

## 1. Stack Tecnológica

- **Vite** (Bundler e servidor de desenvolvimento)
- **TypeScript** (Tipagem estrita para física vetorial, Quaternions e entidades)
- **Three.js** (`GLTFLoader`, `Raycaster`, `EffectComposer` + `UnrealBloomPass`)
- **HTML5 / CSS3** (Camada de HUD tático sobreposta com `pointer-events: none`)
- **Web Audio API / THREE.Audio** (Áudio espacial, variação de pitch do motor e alertas)

---

## 2. Estrutura de Diretórios

```text
ace-web/
├── public/
│   ├── models/
│   │   ├── player_jet.glb       # Caça do jogador (eixo frontal +Z)
│   │   ├── enemy_jet.glb        # Caça inimigo
│   │   ├── sam_site.glb         # Bateria antiaérea / radar terrestre
│   │   └── terrain_map.glb      # Relevo/ilha do level
│   └── audio/
│       ├── engine_loop.ogg      # Loop de turbina (pitch dinâmico)
│       ├── lock_tone.ogg        # Beep de travamento de míssil
│       ├── missile_fire.ogg     # Disparo de míssil
│       ├── cannon_fire.ogg      # Metralhadora Vulcan
│       └── pull_up.ogg          # Alerta de proximidade do solo
├── scripts/
│   └── generate-placeholder-glb.mjs # Gera um .glb de caça low-poly para testes imediatos
├── src/
│   ├── main.ts                  # Bootstrap da aplicação
│   ├── core/
│   │   ├── GameEngine.ts        # Loop principal (requestAnimationFrame + deltaTime clampado)
│   │   ├── AssetManager.ts      # Pré-carregamento assíncrono e cache de .glb e áudio
│   │   ├── InputManager.ts      # Mapeamento de teclado e Gamepad API
│   │   └── AudioManager.ts      # Controle de efeitos sonoros e ganho
│   ├── entities/
│   │   ├── Entity.ts            # Classe base (Object3D, HP, velocidade, isTargetable, faction)
│   │   ├── PlayerJet.ts         # Física arcade via Quaternions + Chase Camera elástica
│   │   ├── EnemyJet.ts          # IA de patrulha, engajamento e manobras evasivas
│   │   ├── GroundTarget.ts      # Alvos terrestres estáticos/móveis (Radar, Bunker, SAM)
│   │   └── Missile.ts           # Navegação proporcional 3D + emissor de fumaça
│   ├── systems/
│   │   ├── WeaponSystem.ts      # Cone de lock-on, troca de alvos (Tab), cooldowns e metralhadora
│   │   ├── CollisionSystem.ts   # Hitboxes esféricas e Raycast de altitude contra o terreno
│   │   ├── ParticleSystem.ts    # Object Pooling para explosões, traçantes e rastros
│   │   └── MissionManager.ts    # Máquina de estados da fase (Briefing -> Waves -> Debriefing)
│   ├── ui/
│   │   ├── HUDController.ts     # Projeção 3D->2D de alvos, Pitch Ladder, SPD, ALT e Radar
│   │   └── MenuController.ts    # Menus de início, pausa e resultado da missão
│   └── levels/
│       └── Level01.ts           # Definição de iluminação, skybox, ondas aéreas e alvos TGT
├── index.html
├── package.json
└── tsconfig.json