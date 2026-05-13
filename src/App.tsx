import { useState, useEffect, useRef } from "react";
import { v4 as uuidv4 } from "uuid";
import { HashRouter, Routes, Route, useNavigate, useParams } from "react-router-dom";
import { 
  doc, 
  setDoc, 
  updateDoc, 
  deleteDoc,
  onSnapshot, 
  collection, 
  getDocs, 
  writeBatch,
  getDoc,
  serverTimestamp,
  query,
  limit
} from "firebase/firestore";
import { db, isConfigValid } from "./lib/firebase";
import { PuzzleBoard } from "./components/PuzzleBoard";
import { PuzzleControls } from "./components/PuzzleControls";
import { PuzzlePiece, Difficulty } from "./types";
import { motion, AnimatePresence } from "motion/react";
import confetti from "canvas-confetti";
import { Howl } from "howler";
import { ChevronDown, ChevronUp } from "lucide-react";

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: any;
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: null, // We aren't using auth specifically here yet
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

// ... existing generatePieces, PASTEL_COLORS ...

const snapSound = new Howl({
  src: ["https://assets.mixkit.co/active_storage/sfx/2568/2568-preview.mp3"], // Subtle interface click
  volume: 0.6,
});

const solveSound = new Howl({
  src: ["https://assets.mixkit.co/active_storage/sfx/1435/1435-preview.mp3"],
  volume: 1.0,
});

function generatePieces(imgUrl: string, diff: { rows: number; cols: number }): PuzzlePiece[] {
  const pieces: PuzzlePiece[] = [];
  const hConnects = Array.from({ length: diff.rows }, () => 
    Array.from({ length: diff.cols - 1 }, () => (Math.random() > 0.5 ? 1 : -1))
  );
  const vConnects = Array.from({ length: diff.rows - 1 }, () => 
    Array.from({ length: diff.cols }, () => (Math.random() > 0.5 ? 1 : -1))
  );

  const pieceW = 800 / diff.cols;
  const pieceH = 600 / diff.rows;
  const slotSize = Math.max(pieceW, pieceH) * 1.4;
  
  const scaleFactor = 2; 
  const wsW = 800 * scaleFactor;
  const wsH = 600 * scaleFactor;

  const wsMinX = (800 - wsW) / 2 + 30;
  const wsMaxX = (800 + wsW) / 2 - slotSize - 30;
  const wsMinY = (600 - wsH) / 2 + 30;
  const wsMaxY = (600 + wsH) / 2 - slotSize - 30;

  const validSlots: {x: number, y: number}[] = [];
  
  for (let sy = wsMinY; sy <= wsMaxY; sy += slotSize) {
    for (let sx = wsMinX; sx <= wsMaxX; sx += slotSize) {
      const inPhoto = sx > -100 && sx < 800 + 100 - slotSize && 
                      sy > -100 && sy < 600 + 100 - slotSize;
      
      if (!inPhoto) {
        validSlots.push({ x: sx, y: sy });
      }
    }
  }

  const shuffledSlots = [...validSlots];
  for (let i = shuffledSlots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffledSlots[i], shuffledSlots[j]] = [shuffledSlots[j], shuffledSlots[i]];
  }

  let slotIdx = 0;
  for (let r = 0; r < diff.rows; r++) {
    for (let c = 0; c < diff.cols; c++) {
      const slot = shuffledSlots[slotIdx % shuffledSlots.length];
      slotIdx++;
      
      pieces.push({
        id: `${r}-${c}`,
        row: r,
        col: c,
        x: slot.x,
        y: slot.y,
        isPlaced: false,
        top: r === 0 ? 0 : -vConnects[r - 1][c],
        bottom: r === diff.rows - 1 ? 0 : vConnects[r][c],
        left: c === 0 ? 0 : -hConnects[r][c - 1],
        right: c === diff.cols - 1 ? 0 : hConnects[r][c],
        groupId: `${r}-${c}`,
      });
    }
  }
  return pieces;
}

const PASTEL_COLORS = [
  "#FFB3BA", "#FFDFBA", "#FFFFBA", "#BAFFC9", "#BAE1FF", 
  "#E0BBE4", "#FFC6FF", "#BDB2FF", "#A0C4FF", "#CAFFBF"
];

function Game() {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const [image, setImage] = useState<string | null>(null);
  const [pieces, setPieces] = useState<PuzzlePiece[]>([]);
  const [difficulty, setDifficulty] = useState<Difficulty>({ rows: 3, cols: 3, targetCount: 9 });
  const [bgColor, setBgColor] = useState("#F2F0E9");
  const [isSolved, setIsSolved] = useState(false);
  const [isToolbarOpen, setIsToolbarOpen] = useState(false);
  const [showImagePreview, setShowImagePreview] = useState(false);
  const [copied, setCopied] = useState(false);
  const [startTime, setStartTime] = useState<number | null>(null);
  const [totalTime, setTotalTime] = useState<string | null>(null);
  const [showRemaining] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [configError, setConfigError] = useState(!isConfigValid);
  const [isLocal, setIsLocal] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const joined = useRef(false);
  const joinedRef = useRef(false);

  const formatTime = (totalSeconds: number) => {
    const mins = Math.floor(totalSeconds / 60);
    const secs = totalSeconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  useEffect(() => {
    if (!startTime || isSolved) return;

    const interval = setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);

    return () => clearInterval(interval);
  }, [startTime, isSolved]);

  const piecesRef = useRef<PuzzlePiece[]>([]);

  useEffect(() => {
    if (!roomId) {
      navigate("/");
      return;
    }

    if (configError) {
      console.warn("Starting in Local Mode (No Firebase configuration found)");
      setIsLocal(true);
      const localData = localStorage.getItem(`puzzle_local_${roomId}`);
      if (localData) {
        try {
          const data = JSON.parse(localData);
          setImage(data.image);
          setPieces(data.pieces);
          piecesRef.current = data.pieces;
          setDifficulty(data.difficulty);
          setBgColor(data.backgroundColor);
          setStartTime(Date.now());
          setIsLoading(false);
          joined.current = true;
          return;
        } catch (e) {
          console.error("Local storage corrupt", e);
        }
      }
      setErrorMessage("Firebase is not configured and no local game data was found for this room.");
      return;
    }

    let roomLoaded = false;
    let piecesLoaded = false;
    let timeoutId: NodeJS.Timeout;

    const checkReady = () => {
      if (roomLoaded && piecesLoaded) {
        setIsLoading(false);
        setErrorMessage(null);
        if (timeoutId) clearTimeout(timeoutId);
      }
    };

    // 1. Listen to Room metadata
    const roomRef = doc(db, "rooms", roomId);
    const unsubscribeRoom = onSnapshot(roomRef, (snapshot: any) => {
      if (snapshot.exists()) {
        const data = snapshot.data();
        setImage(data.image);
        setDifficulty(data.difficulty);
        setBgColor(data.backgroundColor || "#F2F0E9");
        
        if (data.createdAt) {
          const serverStartTime = typeof data.createdAt.toMillis === 'function' 
            ? data.createdAt.toMillis() 
            : data.createdAt;
          setStartTime(serverStartTime);
        } else if (!startTime) {
          setStartTime(Date.now());
        }
        
        joined.current = true;
        roomLoaded = true;
        checkReady();
      } else {
        // If we get a snapshot from the server (not cache) and it doesn't exist, it's a real error
        if (!snapshot.metadata.fromCache) {
          console.error("Room not found");
          setErrorMessage("This puzzle room does not exist or has been deleted.");
          if (timeoutId) clearTimeout(timeoutId);
        }
      }
    }, (error) => {
      console.error("Room snapshot error:", error);
      setErrorMessage("Failed to connect to the game session.");
      if (timeoutId) clearTimeout(timeoutId);
    });

    // 2. Listen to Pieces
    const piecesCollRef = collection(db, "rooms", roomId, "pieces");
    const unsubscribePieces = onSnapshot(piecesCollRef, (snapshot: any) => {
      const updatedMap = new Map();
      snapshot.forEach((doc) => {
        updatedMap.set(doc.id, { id: doc.id, ...doc.data() } as PuzzlePiece);
      });
      
      const syncedPieces = Array.from(updatedMap.values()).sort((a, b) => a.id.localeCompare(b.id));
      
      if (syncedPieces.length > 0) {
        setPieces(syncedPieces);
        piecesRef.current = syncedPieces;
        piecesLoaded = true;
        checkReady();
      } else if (!snapshot.metadata.fromCache) {
        // We received a confirmed empty snapshot from the server
        piecesLoaded = true;
        checkReady();
      }
    }, (error) => {
      console.error("Pieces snapshot error:", error);
      setErrorMessage("Failed to sync puzzle pieces.");
      if (timeoutId) clearTimeout(timeoutId);
    });

    timeoutId = setTimeout(() => {
      if (isLoading && !errorMessage) {
        // Instead of a fatal error, just show a hint in the loading screen?
        // Actually, let's just make the timeout much longer and more descriptive.
        setErrorMessage("Connection is taking longer than expected. Please check your internet or try refreshing.");
      }
    }, 45000);

    return () => {
      clearTimeout(timeoutId);
      unsubscribeRoom();
      unsubscribePieces();
    };
  }, [roomId, navigate]);

  const handlePieceMove = async (pieceId: string, x: number, y: number, isPlaced: boolean, newGroupId?: string) => {
    // ALWAYS use the latest pieces from the ref to avoid stale closure issues
    const currentPieces = piecesRef.current;
    const movedPiece = currentPieces.find(p => p.id === pieceId);
    if (!movedPiece) return;

    const dx = x - movedPiece.x;
    const dy = y - movedPiece.y;
    const targetGroupId = newGroupId || movedPiece.groupId;

    // 1. Calculate the new state
    const updated = currentPieces.map((p) => {
      if (p.groupId === movedPiece.groupId) {
        return { 
          ...p, 
          x: p.x + dx, 
          y: p.y + dy, 
          isPlaced: isPlaced || p.isPlaced,
          groupId: targetGroupId
        };
      }
      return p;
    });

    // 2. Local Update
    setPieces(updated);
    piecesRef.current = updated;

    const newlyPlaced = isPlaced && !movedPiece.isPlaced;
    if (newlyPlaced) {
      snapSound.play();
      if (typeof navigator !== 'undefined' && navigator.vibrate) {
        navigator.vibrate(30);
      }
    }

    const allSolved = updated.length > 0 && updated.every((p) => p.isPlaced);
    if (allSolved && !isSolved) {
      setIsSolved(true);
      if (startTime) {
        const finalDuration = Math.floor((Date.now() - startTime) / 1000);
        setTotalTime(formatTime(finalDuration));
      }
      confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
      solveSound.play();
    } else if (!allSolved && isSolved) {
      setIsSolved(false);
    }

    // 3. Firestore Update
    if (roomId && !isLocal) {
      const batch = writeBatch(db);
      updated.filter(p => p.groupId === targetGroupId).forEach(p => {
        const pieceRef = doc(db, "rooms", roomId, "pieces", p.id);
        batch.update(pieceRef, {
          x: p.x,
          y: p.y,
          isPlaced: p.isPlaced,
          groupId: p.groupId,
          updatedAt: serverTimestamp()
        });
      });

      try {
        await batch.commit();
      } catch (error) {
        console.error("Failed to update pieces:", error);
      }
    } else if (roomId && isLocal) {
      localStorage.setItem(`puzzle_local_${roomId}`, JSON.stringify({
        image,
        pieces: updated,
        difficulty,
        backgroundColor: bgColor,
      }));
    }
  };

  const handleBgChange = async (color: string) => {
    setBgColor(color);
    if (roomId) {
      if (isLocal) {
        localStorage.setItem(`puzzle_local_${roomId}`, JSON.stringify({
          image,
          pieces,
          difficulty,
          backgroundColor: color,
        }));
        return;
      }
      
      const roomRef = doc(db, "rooms", roomId);
      try {
        await updateDoc(roomRef, {
          backgroundColor: color,
          updatedAt: serverTimestamp()
        });
      } catch (error) {
        console.error("Failed to update background in Firestore:", error);
      }
    }
  };

  const handleReturnToEditor = async () => {
    if (roomId) {
      if (isLocal) {
        localStorage.removeItem(`puzzle_local_${roomId}`);
      } else {
        try {
          // Deleting the room document will trigger the 'Room found' failure 
          // in all active sessions via the onSnapshot listener.
          await deleteDoc(doc(db, "rooms", roomId));
        } catch (error) {
          console.error("Failed to delete room:", error);
        }
      }
    }
    navigate("/");
  };

  const copyLink = async () => {
    const url = window.location.href;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(url);
      } else {
        throw new Error("Clipboard API unavailable");
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      try {
        const textArea = document.createElement("textarea");
        textArea.value = url;
        textArea.style.position = "fixed";
        textArea.style.left = "-9999px";
        textArea.style.top = "0";
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        const successful = document.execCommand("copy");
        document.body.removeChild(textArea);
        if (successful) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }
      } catch (err2) {
        console.error("Failed to copy", err2);
      }
    }
  };

  if (configError) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-stone-950 text-white p-8 text-center">
        <h1 className="text-2xl font-serif italic mb-4">Configuration Required</h1>
        <p className="text-stone-400 max-w-md mb-8">
          Please provide your Firebase credentials in the App Settings to enable real-time multiplayer.
        </p>
        <button 
          onClick={() => setConfigError(!isConfigValid)}
          className="px-6 py-2 bg-white text-black rounded-full font-bold uppercase text-[10px] tracking-widest hover:bg-stone-200 transition-all"
        >
          Retry Connection
        </button>
      </div>
    );
  }

  if (errorMessage) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-stone-950 text-white p-8 text-center">
        <h1 className="text-2xl font-serif italic mb-4">Oops!</h1>
        <p className="text-stone-400 max-w-md mb-8">{errorMessage}</p>
        <button 
          onClick={() => navigate("/")}
          className="px-6 py-2 bg-white text-black rounded-full font-bold uppercase text-[10px] tracking-widest hover:bg-stone-200 transition-all"
        >
          Return Home
        </button>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="h-screen w-full flex flex-col items-center justify-center bg-stone-950 text-white p-8">
        <div className="font-serif italic text-2xl mb-4">Joining session...</div>
        {isLocal && <p className="text-stone-400 text-xs">Running in Offline Mode</p>}
      </div>
    );
  }

  const completionPercentage = pieces.length > 0
    ? Math.floor((pieces.filter(p => p.isPlaced).length / pieces.length) * 100)
    : 0;

  return (
    <div
      className="h-screen transition-colors duration-500 overflow-hidden font-sans"
      style={{ backgroundColor: bgColor }}
    >
      <main className="w-full h-full flex flex-col items-center relative p-0 overflow-hidden">
        {/* Game Stats Overlay */}
        <div className="absolute top-12 left-12 z-40 flex flex-col gap-1 pointer-events-none">
          <div className="bg-white/60 backdrop-blur-xl px-4 py-2 rounded-2xl shadow-sm border border-white/40 flex items-center gap-4">
            <div className="flex flex-col">
              <span className="text-[8px] uppercase tracking-[0.2em] font-bold text-stone-400 leading-none mb-1">Time</span>
              <span className="text-xl font-mono text-stone-800 tabular-nums leading-none">
                {formatTime(elapsedSeconds)}
              </span>
            </div>
            <div className="w-px h-6 bg-stone-200" />
            <div className="flex flex-col">
              <span className="text-[8px] uppercase tracking-[0.2em] font-bold text-stone-400 leading-none mb-1">Progress</span>
              <span className="text-xl font-mono text-stone-800 tabular-nums leading-none">
                {completionPercentage}%
              </span>
            </div>
          </div>
        </div>

        <header className="absolute top-12 left-1/2 -translate-x-1/2 w-fit pointer-events-none z-40">
          <div className="flex flex-col items-center gap-2 pointer-events-auto">
            <button
              onClick={() => setIsToolbarOpen(!isToolbarOpen)}
              className="bg-white/90 backdrop-blur-xl px-4 py-2 rounded-full shadow-xl border border-white hover:bg-white transition-all active:scale-95 group flex items-center gap-2"
              title={isToolbarOpen ? "Hide Controls" : "Show Controls"}
            >
              <span className="text-[10px] uppercase tracking-widest font-bold text-stone-500 group-hover:text-stone-900">
                {isToolbarOpen ? "Close Menu" : "Game Menu"}
              </span>
              {isToolbarOpen ? (
                <ChevronUp size={16} className="text-stone-600 group-hover:text-stone-900" />
              ) : (
                <ChevronDown size={16} className="text-stone-600 group-hover:text-stone-900" />
              )}
            </button>

            <AnimatePresence>
              {isToolbarOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -20, scale: 0.95 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -20, scale: 0.95 }}
                  transition={{ type: "spring", damping: 20, stiffness: 300 }}
                  className="flex flex-wrap justify-center gap-4 bg-white/80 backdrop-blur-xl px-6 py-3 rounded-2xl shadow-2xl border border-white ring-1 ring-black/5 items-center"
                >
                  <div className="flex gap-1 border-r border-stone-200 pr-4 mr-2">
                    {PASTEL_COLORS.map((color) => (
                      <button
                        key={color}
                        onClick={() => handleBgChange(color)}
                        className={`w-5 h-5 rounded-full border transition-transform hover:scale-125 active:scale-95 ${
                          bgColor === color ? "border-stone-800 scale-110" : "border-white"
                        }`}
                        style={{ backgroundColor: color }}
                      />
                    ))}
                  </div>
                  <button
                    onClick={copyLink}
                    className={`text-[10px] font-bold uppercase tracking-widest transition-all px-3 py-1.5 border-r border-stone-200 ${
                      copied ? "text-green-600" : "text-stone-600 hover:text-stone-900"
                    }`}
                  >
                    {copied ? "Copied!" : "Copy Link"}
                  </button>
                  <button
                    onClick={() => setShowImagePreview(true)}
                    className="text-[10px] font-bold uppercase tracking-widest text-stone-600 hover:text-stone-900 transition-all px-3 py-1.5 border-r border-stone-200"
                  >
                    Image Preview
                  </button>
                  <button
                    onClick={handleReturnToEditor}
                    className="text-[10px] font-bold uppercase tracking-widest text-stone-600 hover:text-red-500 transition-colors px-3 py-1.5"
                  >
                    Return to Lobby
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </header>

        <div className="w-full h-full flex flex-col items-center justify-center">
          <div className="relative group/board w-full h-full flex-1">
            <PuzzleBoard
              image={image!}
              pieces={pieces}
              difficulty={difficulty}
              onPieceMove={handlePieceMove}
              showHints={showRemaining}
              backgroundColor={bgColor}
            />
            
            <AnimatePresence>
              {isSolved && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.9 }}
                  className="absolute inset-0 flex items-center justify-center pointer-events-auto z-50 bg-stone-900/40 backdrop-blur-md"
                >
                  <div className="bg-white p-16 rounded-[40px] shadow-2xl text-center border border-white/20">
                    <motion.h2 
                      initial={{ y: 20 }}
                      animate={{ y: 0 }}
                      className="font-serif text-8xl italic text-stone-800 leading-none"
                    >
                      Bravo.
                    </motion.h2>
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.3 }}
                      className="mt-8 space-y-2"
                    >
                      <p className="uppercase tracking-[0.4em] text-[10px] text-stone-400 font-bold">
                        Completion Time
                      </p>
                      <p className="text-4xl font-mono text-stone-800 tracking-tighter">
                        {totalTime || "--:--"}
                      </p>
                    </motion.div>
                    
                    <motion.div
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ delay: 0.5 }}
                      className="mt-12"
                    >
                      <button
                        onClick={handleReturnToEditor}
                        className="bg-stone-900 text-white px-10 py-4 rounded-full font-bold uppercase tracking-widest text-[11px] hover:bg-stone-800 transition-all hover:scale-105 active:scale-95 shadow-lg shadow-black/10"
                      >
                        Return to Editor
                      </button>
                    </motion.div>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          
          <div className="h-16 flex items-center justify-center">
            <p className="text-stone-400 text-[10px] font-bold uppercase tracking-[0.2em] opacity-40">
              Drag pieces to the target area • Scroll to Zoom • Drag background to Pan
            </p>
          </div>
        </div>
      </main>

      <AnimatePresence>
        {showImagePreview && image && (
          <motion.div
            initial={{ opacity: 0, scale: 0.9, x: "-50%", y: "-50%" }}
            animate={{ opacity: 1, scale: 1, x: "-50%", y: "-50%" }}
            exit={{ opacity: 0, scale: 0.9, x: "-50%", y: "-50%" }}
            className="fixed top-1/2 left-1/2 z-[60] w-[45vw] max-w-sm bg-white p-4 rounded-[2rem] shadow-2xl border border-white"
          >
            <div className="relative group/preview">
              <img 
                src={image} 
                alt="Puzzle Preview" 
                className="w-full h-auto rounded-2xl shadow-inner border border-black/5" 
              />
              <button
                onClick={() => setShowImagePreview(false)}
                className="absolute -top-10 right-0 text-[10px] font-bold uppercase tracking-widest text-stone-500 hover:text-stone-900 bg-white/80 backdrop-blur-md px-4 py-2 rounded-full border border-white transition-all shadow-lg"
              >
                Close Preview
              </button>
            </div>
            <div className="mt-4 text-center">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-stone-400">
                Puzzle Reference Image
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {showImagePreview && (
          <motion.div 
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={() => setShowImagePreview(false)}
            className="fixed inset-0 bg-stone-950/40 backdrop-blur-sm z-[55]"
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function Menu() {
  const navigate = useNavigate();
  const [configError, setConfigError] = useState(!isConfigValid);

  const handleStart = async (imgData: string, diff: Difficulty) => {
    const newRoomId = uuidv4();
    const newPieces = generatePieces(imgData, diff);
    
    if (configError) {
      console.warn("Starting Local session (No Firebase config). Multiplayer will be disabled.");
      const initialState = {
        image: imgData,
        pieces: newPieces,
        difficulty: diff,
        backgroundColor: "#F2F0E9",
      };
      localStorage.setItem(`puzzle_local_${newRoomId}`, JSON.stringify(initialState));
      navigate(`/game/${newRoomId}`);
      return;
    }

    try {
      console.log("Saving room metadata to project:", doc(db, "rooms", newRoomId).firestore.app.options.projectId);
      console.log("Namespace/RoomId:", newRoomId);
      // 1. Create Room document
      const roomRef = doc(db, "rooms", newRoomId);
      await setDoc(roomRef, {
        image: imgData,
        difficulty: diff,
        backgroundColor: "#F2F0E9",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });

      console.log("Saving total pieces:", newPieces.length);
      // 2. Create Pieces subcollection in batches
      const BATCH_SIZE = 400; // Firestore limit is 500
      for (let i = 0; i < newPieces.length; i += BATCH_SIZE) {
        const batch = writeBatch(db);
        const chunk = newPieces.slice(i, i + BATCH_SIZE);
        
        chunk.forEach((piece) => {
          const pieceRef = doc(db, "rooms", newRoomId, "pieces", piece.id);
          const { id, ...pieceData } = piece;
          batch.set(pieceRef, {
            ...pieceData,
            updatedAt: serverTimestamp()
          });
        });
        
        console.log(`Committing batch ${i / BATCH_SIZE + 1}...`);
        await batch.commit();
      }

      console.log("Game initialization complete.");
      navigate(`/game/${newRoomId}`);
    } catch (error: any) {
      console.error("DEBUG - Full Error Object:", error);
      
      const isPermissionError = error.code === 'permission-denied' || error.message?.includes('permissions');
      
      if (isPermissionError) {
        const proceedLocal = confirm(
          "Firebase connectivity issue: Missing or insufficient permissions.\n\n" +
          "Your Firestore Security Rules might be blocking access, or the project quota is exceeded.\n\n" +
          "Would you like to start in 'Local Mode' instead? (Multiplayer will be disabled, but you can still play solo)"
        );
        
        if (proceedLocal) {
          console.warn("User opted for Local Mode after Firebase failure.");
          const initialState = {
            image: imgData,
            pieces: newPieces,
            difficulty: diff,
            backgroundColor: "#F2F0E9",
          };
          localStorage.setItem(`puzzle_local_${newRoomId}`, JSON.stringify(initialState));
          navigate(`/game/${newRoomId}`);
          return;
        }
      }
      
      const errorMessage = isPermissionError
        ? "Missing or insufficient permissions. Please check your Firestore Security Rules in the Firebase Console."
        : error.message || "Unknown error";
      alert(`Failed to start game: ${errorMessage}`);
    }
  };

  return (
    <div className="h-screen w-full flex flex-col items-center justify-center relative bg-stone-950 overflow-y-auto">
      <div 
        className="absolute inset-0 z-0"
        style={{
          backgroundImage: "url('https://images.unsplash.com/photo-1503256207526-0d5d80fa2f47?q=80&w=1920&auto=format&fit=crop')",
          backgroundSize: "cover",
          backgroundPosition: "center",
          opacity: 0.4
        }}
      />
      <div className="w-full max-w-5xl pb-12 px-4 z-10">
        <PuzzleControls onStart={handleStart} initialDifficulty={{ rows: 3, cols: 3, targetCount: 9 }} />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/" element={<Menu />} />
        <Route path="/game/:roomId" element={<Game />} />
        {/* Fallback for any other route */}
        <Route path="*" element={<Menu />} />
      </Routes>
    </HashRouter>
  );
}
