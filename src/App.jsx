import HandTracker from "./components/HandTracker";
import "./App.css";

function App() {
  return (
    <div className="app-container">
      <header className="app-header">
        <h1 className="app-title">AirKanji 空字</h1>
        <p className="app-subtitle">
          Pinch thumb & index to <strong>Draw</strong> &bull; Open palm to <strong>Erase</strong>
        </p>
      </header>

      <main className="app-main">
        <HandTracker />
      </main>

      <footer className="app-footer">
        <div className="gesture-guide">
          <div className="guide-item">
            <span className="guide-icon">👌</span>
            <span><strong>Pinch:</strong> Draw strokes in the air</span>
          </div>
          <div className="guide-item">
            <span className="guide-icon">✋</span>
            <span><strong>Open Palm:</strong> Erase strokes</span>
          </div>
          <div className="guide-item">
            <span className="guide-icon">☝️</span>
            <span><strong>Index Point:</strong> Hover pointer</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
