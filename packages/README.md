# Packages

| Package                                   | Description                                                                                                                        |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| [api-contract](api-contract/)             | The open contract of the Wendoo API service: account session, connection tickets, the cross-site handoff, and their client-side support |
| [app-host](app-host/)                     | Project management, project file storage, and IDB persistence for Wendoo apps                                                   |
| [assistant-bridge](assistant-bridge/)     | The Assistant tool contract, catalog digest, trace summarizer, target adapter interface, and rehearsal adapter kit                 |
| [assistant-harness](assistant-harness/)   | The Assistant's agent loop, system prompt, conversation, turn events, and the transport contract a model provider implements       |
| [assistant-panel](assistant-panel/)       | What a person sees of the Assistant in a web app: its conversation about each brain, its setup, and its section of the settings     |
| [assistant-providers](assistant-providers/) | What a model provider of the Assistant is, and the providers themselves, each under its own entry                              |
| [assistant-relay](assistant-relay/)       | The assistant relay protocol: session handshake, turn events, and the tool-call wire of the split loop                             |
| [assistant-trials](assistant-trials/)     | Tries the Assistant on an app's written requests: a dry check with a cost estimate, and live runs under a spending limit            |
| [bridge-app](bridge-app/)                 | App-side client for the Wendoo bridge                                                                                           |
| [bridge-client](bridge-client/)           | Client SDK for the Wendoo Lang VS Code bridge                                                                                   |
| [bridge-protocol](bridge-protocol/)       | WebSocket protocol types and schemas for the Wendoo VS Code bridge                                                              |
| [bridge-session](bridge-session/)         | Session engine of the Wendoo bridge relays: pairing, binding tokens, join codes, liveness, and ending                           |
| [cli](cli/)                               | Command-line tools for Wendoo projects                                                                                          |
| [conformance](conformance/)               | Cross-VM conformance corpus: the shared host profile, trace grammar, and goldens every Wendoo VM is verified against            |
| [core](core/)                             | Core implementation of the Wendoo language -- tile types, brain runtime, language service, and compiler                         |
| [docs](docs/)                             | Shared documentation sidebar and rendering components for Wendoo web applications                                               |
| [identity](identity/)                     | Who is signed in to an app: what an identity provider is, the current identity, and sign-in with Hugging Face                      |
| [join-codes](join-codes/)                 | Generator of the three-word join codes people type to join a Wendoo session                                                     |
| [service-api](service-api/)               | Request/response schemas, shared enums, error shapes, and serialization formats for the Wendoo backend service API              |
| [ts-compiler](ts-compiler/)               | TypeScript-to-Wendoo bytecode compiler for sensors and actuators implemented in TypeScript                                      |
| [ui](ui/)                                 | Shared React UI components including primitives and the full brain editor                                                          |
