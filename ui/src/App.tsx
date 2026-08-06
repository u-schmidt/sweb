import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";

// Die React-App, die im Tauri-Fenster läuft.
// `invoke("greet", { name })` ruft den Rust-Command `greet` über IPC auf —
// das ist der Kanal zwischen Web-UI und Rust-Backend.
function App() {
  const [name, setName] = useState("");
  const [message, setMessage] = useState("");

  async function handleGreet() {
    // invoke gibt ein Promise zurück; der Rückgabewert des Rust-Commands
    // (String) landet hier.
    const result = await invoke<string>("greet", { name });
    setMessage(result);
  }

  return (
    <div style={{ fontFamily: "sans-serif", padding: "2rem" }}>
      <h1>Sweb — Story-Web</h1>
      <p>Test der Tauri-IPC-Verbindung zwischen Web-UI und Rust-Backend.</p>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Dein Name"
      />
      <button onClick={handleGreet}>Grüßen</button>
      {message && <p style={{ marginTop: "1rem" }}>{message}</p>}
    </div>
  );
}

export default App;
