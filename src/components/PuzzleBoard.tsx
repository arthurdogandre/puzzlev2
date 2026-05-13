import React, { useEffect, useState, useRef } from "react";
import { Stage, Layer, Shape, Rect, Group } from "react-konva";
import useImage from "use-image";
import { PuzzlePiece, Difficulty } from "../types";

interface Props {
  image: string;
  pieces: PuzzlePiece[];
  difficulty: Difficulty;
  onPieceMove: (id: string, x: number, y: number, isPlaced: boolean, newGroupId?: string) => void;
  showHints: boolean;
  backgroundColor: string;
}

export const PuzzleBoard: React.FC<Props> = ({
  image,
  pieces,
  difficulty,
  onPieceMove,
  showHints,
  backgroundColor,
}) => {
  const [img] = useImage(image);
  const [dimensions, setDimensions] = useState({ width: 0, height: 0 });
  const [containerSize, setContainerSize] = useState({ width: 800, height: 600 });
  const [scale, setScale] = useState(0.7); // Zoomed out by default to see pieces
  const [stagePos, setStagePos] = useState({ x: 0, y: 0 });
  const [workspaceSize, setWorkspaceSize] = useState({ width: 2000, height: 1500 });
  const containerRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<any>(null);
  const lastCenter = useRef<{ x: number, y: number } | null>(null);
  const lastDist = useRef<number>(0);

  useEffect(() => {
    const observer = new ResizeObserver((entries) => {
      for (let entry of entries) {
        const { width, height } = entry.contentRect;
        setContainerSize({ width, height });
        
        // Center the stage on load
        setStagePos({
          x: (width - workspaceSize.width * scale) / 2,
          y: (height - workspaceSize.height * scale) / 2
        });
      }
    });
    if (containerRef.current) observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, [scale, workspaceSize]);

  useEffect(() => {
    if (img) {
      const ratio = img.width / img.height;
      let w = 800; // Standard photo size on workspace
      let h = w / ratio;
      if (h > 550) {
        h = 550;
        w = h * ratio;
      }
      setDimensions({ width: w, height: h });
      
      // Calculate dynamic workspace (approx 2x dimensions of photo)
      const scaleFactor = 2;
      setWorkspaceSize({
        width: w * scaleFactor,
        height: h * scaleFactor
      });
    }
  }, [img]);

  const pieceWidth = dimensions.width / difficulty.cols;
  const pieceHeight = dimensions.height / difficulty.rows;

  const handleDragEnd = (id: string, x: number, y: number) => {
    const piece = pieces.find((p) => p.id === id);
    if (!piece || piece.isPlaced) return;

    // 1. Check for Snap to Board (Original Position)
    const targetX = piece.col * pieceWidth;
    const targetY = piece.row * pieceHeight;
    const distanceToTarget = Math.sqrt(Math.pow(x - targetX, 2) + Math.pow(y - targetY, 2));
    const tolerance = 40;

    if (distanceToTarget < tolerance) {
      onPieceMove(id, targetX, targetY, true);
      return;
    }

    // 2. Check for Snap to Neighbors
    // We only care about neighbors that are NOT in the same group
    const dx = x - piece.x;
    const dy = y - piece.y;

    for (const other of pieces) {
      if (other.id === id || other.groupId === piece.groupId) continue;

      // Calculate where piece *should* be relative to other
      const relTargetX = other.x + (piece.col - other.col) * pieceWidth;
      const relTargetY = other.y + (piece.row - other.row) * pieceHeight;

      const distToOther = Math.sqrt(Math.pow(x - relTargetX, 2) + Math.pow(y - relTargetY, 2));

      if (distToOther < tolerance) {
        // Snap to this neighbor's relative group
        // If the neighbor is already placed, the whole moved group becomes placed
        onPieceMove(id, relTargetX, relTargetY, other.isPlaced, other.groupId);
        return;
      }
    }

    // 3. Just move locally if no snap
    onPieceMove(id, x, y, false);
  };

  const handleWheel = (e: any) => {
    e.evt.preventDefault();
    const scaleBy = 1.05;
    const stage = stageRef.current;
    if (!stage) return;

    const oldScale = scale;
    const pointer = stage.getPointerPosition();

    if (!pointer) return;

    const mousePointTo = {
      x: (pointer.x - stagePos.x) / oldScale,
      y: (pointer.y - stagePos.y) / oldScale,
    };

    const newScale = e.evt.deltaY < 0 ? oldScale * scaleBy : oldScale / scaleBy;
    const finalScale = Math.max(0.2, Math.min(newScale, 5));
    setScale(finalScale);

    setStagePos({
      x: pointer.x - mousePointTo.x * finalScale,
      y: pointer.y - mousePointTo.y * finalScale,
    });
  };

  const handleTouchStart = (e: any) => {
    const touch1 = e.evt.touches[0];
    const touch2 = e.evt.touches[1];

    if (touch1 && touch2) {
      // Prevent stage dragging while pinching
      if (stageRef.current.isDragging()) {
        stageRef.current.stopDrag();
      }

      const p1 = { x: touch1.clientX, y: touch1.clientY };
      const p2 = { x: touch2.clientX, y: touch2.clientY };

      lastCenter.current = {
        x: (p1.x + p2.x) / 2,
        y: (p1.y + p2.y) / 2,
      };
      lastDist.current = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));
    }
  };

  const handleTouchMove = (e: any) => {
    const touch1 = e.evt.touches[0];
    const touch2 = e.evt.touches[1];

    if (touch1 && touch2) {
      e.evt.preventDefault();
      const p1 = { x: touch1.clientX, y: touch1.clientY };
      const p2 = { x: touch2.clientX, y: touch2.clientY };

      const center = {
        x: (p1.x + p2.x) / 2,
        y: (p1.y + p2.y) / 2,
      };
      const dist = Math.sqrt(Math.pow(p2.x - p1.x, 2) + Math.pow(p2.y - p1.y, 2));

      if (lastDist.current > 0) {
        const oldScale = scale;
        
        const mousePointTo = {
          x: (center.x - stagePos.x) / oldScale,
          y: (center.y - stagePos.y) / oldScale,
        };

        const newScale = oldScale * (dist / lastDist.current);
        const finalScale = Math.max(0.2, Math.min(newScale, 5));
        
        setScale(finalScale);
        setStagePos({
          x: center.x - mousePointTo.x * finalScale,
          y: center.y - mousePointTo.y * finalScale,
        });
      }

      lastDist.current = dist;
      lastCenter.current = center;
    }
  };

  const handleTouchEnd = () => {
    lastDist.current = 0;
    lastCenter.current = null;
  };

  if (!img) return <div className="text-stone-400 animate-pulse font-serif italic text-2xl">Preparing Canvas...</div>;

  const boardX = (workspaceSize.width - dimensions.width) / 2;
  const boardY = (workspaceSize.height - dimensions.height) / 2;

  return (
    <div 
      ref={containerRef}
      className="w-full h-full flex items-center justify-center overflow-hidden relative group"
      style={{ backgroundColor: backgroundColor }}
    >
      <Stage 
        width={containerSize.width} 
        height={containerSize.height}
        ref={stageRef}
        onWheel={handleWheel}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        draggable={true}
        x={stagePos.x}
        y={stagePos.y}
        scaleX={scale}
        scaleY={scale}
        onDragEnd={(e) => {
          if (e.target === stageRef.current) {
            setStagePos({ x: e.target.x(), y: e.target.y() });
          }
        }}
      >
        <Layer>
          {/* Workspace Boundary */}
          <Rect
            x={0}
            y={0}
            width={workspaceSize.width}
            height={workspaceSize.height}
            stroke="#000000"
            strokeWidth={8}
            dash={[30, 15]}
            opacity={0.3}
          />
          <Rect
            x={0}
            y={0}
            width={workspaceSize.width}
            height={workspaceSize.height}
            fill="white"
            opacity={0.04}
          />

          {/* Guidelines Group */}
          <Group x={boardX} y={boardY}>
            <Rect
              width={dimensions.width}
              height={dimensions.height}
              stroke="#000000"
              strokeWidth={5}
              opacity={0.4}
              fill="rgba(0,0,0,0.03)"
            />

            {showHints &&
              pieces.map((p) => (
                <Rect
                  key={`hint-${p.id}`}
                  x={p.col * pieceWidth}
                  y={p.row * pieceHeight}
                  width={pieceWidth}
                  height={pieceHeight}
                  stroke="rgba(0,0,0,0.05)"
                  strokeWidth={1}
                />
              ))}

            {pieces.filter((p) => p.isPlaced).map((p) => (
              <PuzzlePieceItem
                key={p.id}
                piece={p}
                img={img}
                pieceWidth={pieceWidth}
                pieceHeight={pieceHeight}
                imgDimensions={{ width: img.width, height: img.height }}
                boardDimensions={dimensions}
                onDragEnd={handleDragEnd}
                isDraggable={false}
                offsetX={0}
                offsetY={0}
              />
            ))}
          </Group>

          {/* Unplaced pieces grouped by groupId */}
          {Object.entries(
            pieces
              .filter((p) => !p.isPlaced)
              .reduce((acc, p) => {
                if (!acc[p.groupId]) acc[p.groupId] = [];
                acc[p.groupId].push(p);
                return acc;
              }, {} as Record<string, PuzzlePiece[]>)
          ).map(([gid, groupPieces]) => (
            <Group
              key={`group-${gid}`}
              draggable
              x={0}
              y={0}
              onDragStart={(e) => {
                e.target.moveToTop();
                // We can use the container's cursor for feedback
                const stage = e.target.getStage();
                if (stage) stage.container().style.cursor = 'grabbing';
              }}
              onDragEnd={(e) => {
                const stage = e.target.getStage();
                if (stage) stage.container().style.cursor = 'default';
                
                const node = e.target;
                const dx = node.x();
                const dy = node.y();
                node.x(0);
                node.y(0);

                const first = groupPieces[0];
                handleDragEnd(first.id, first.x + dx, first.y + dy);
              }}
              onMouseEnter={(e) => {
                const stage = e.target.getStage();
                if (stage) stage.container().style.cursor = 'grab';
              }}
              onMouseLeave={(e) => {
                const stage = e.target.getStage();
                if (stage) stage.container().style.cursor = 'default';
              }}
            >
              {groupPieces.map((p) => (
                <PuzzlePieceItem
                  key={p.id}
                  piece={p}
                  img={img}
                  pieceWidth={pieceWidth}
                  pieceHeight={pieceHeight}
                  imgDimensions={{ width: img.width, height: img.height }}
                  boardDimensions={dimensions}
                  onDragEnd={() => {}} // Handled by Group
                  isDraggable={false} // Disable individual dragging
                  offsetX={boardX}
                  offsetY={boardY}
                />
              ))}
            </Group>
          ))}
        </Layer>
      </Stage>
      
    </div>
  );
};

interface PieceProps {
  piece: PuzzlePiece;
  img: HTMLImageElement;
  pieceWidth: number;
  pieceHeight: number;
  imgDimensions: { width: number; height: number };
  boardDimensions: { width: number; height: number };
  onDragEnd: (id: string, x: number, y: number) => void;
  isDraggable: boolean;
  offsetX: number;
  offsetY: number;
}

const PuzzlePieceItem: React.FC<PieceProps> = ({
  piece,
  img,
  pieceWidth,
  pieceHeight,
  imgDimensions,
  boardDimensions,
  onDragEnd,
  isDraggable,
  offsetX,
  offsetY,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const shapeRef = useRef<any>(null);

  const drawPieceShape = (context: any, shape: any) => {
    const w = pieceWidth;
    const h = pieceHeight;
    const r = 4; // Corner radius for soften edges
    
    // Mushroom-like shape with a distinct neck and head - slightly larger
    const tabSize = Math.min(w, h) * 0.15;
    const neckSize = tabSize * 0.35;
    
    context.beginPath();
    context.moveTo(r, 0);

    // Top
    if (piece.top !== 0) {
      const dir = piece.top; // 1 for Out, -1 for In
      context.lineTo(w * 0.5 - neckSize, 0);
      context.bezierCurveTo(
        w * 0.5 - neckSize, -tabSize * dir * 0.2,
        w * 0.5 - tabSize * 0.8, -tabSize * dir * 0.6,
        w * 0.5 - tabSize * 0.8, -tabSize * dir * 0.9
      );
      context.arc(w * 0.5, -tabSize * dir * 0.9, tabSize * 0.8, Math.PI, 0, dir < 0);
      context.bezierCurveTo(
        w * 0.5 + tabSize * 0.8, -tabSize * dir * 0.6,
        w * 0.5 + neckSize, -tabSize * dir * 0.2,
        w * 0.5 + neckSize, 0
      );
    }
    context.lineTo(w - r, 0);
    context.quadraticCurveTo(w, 0, w, r);

    // Right
    if (piece.right !== 0) {
      const dir = piece.right;
      context.lineTo(w, h * 0.5 - neckSize);
      context.bezierCurveTo(
        w + tabSize * dir * 0.2, h * 0.5 - neckSize,
        w + tabSize * dir * 0.6, h * 0.5 - tabSize * 0.8,
        w + tabSize * dir * 0.9, h * 0.5 - tabSize * 0.8
      );
      context.arc(w + tabSize * dir * 0.9, h * 0.5, tabSize * 0.8, -Math.PI / 2, Math.PI / 2, dir < 0);
      context.bezierCurveTo(
        w + tabSize * dir * 0.6, h * 0.5 + tabSize * 0.8,
        w + tabSize * dir * 0.2, h * 0.5 + neckSize,
        w, h * 0.5 + neckSize
      );
    }
    context.lineTo(w, h - r);
    context.quadraticCurveTo(w, h, w - r, h);

    // Bottom
    if (piece.bottom !== 0) {
      const dir = piece.bottom;
      context.lineTo(w * 0.5 + neckSize, h);
      context.bezierCurveTo(
        w * 0.5 + neckSize, h + tabSize * dir * 0.2,
        w * 0.5 + tabSize * 0.8, h + tabSize * dir * 0.6,
        w * 0.5 + tabSize * 0.8, h + tabSize * dir * 0.9
      );
      context.arc(w * 0.5, h + tabSize * dir * 0.9, tabSize * 0.8, 0, Math.PI, dir < 0);
      context.bezierCurveTo(
        w * 0.5 - tabSize * 0.8, h + tabSize * dir * 0.6,
        w * 0.5 - neckSize, h + tabSize * dir * 0.2,
        w * 0.5 - neckSize, h
      );
    }
    context.lineTo(r, h);
    context.quadraticCurveTo(0, h, 0, h - r);

    // Left
    if (piece.left !== 0) {
      const dir = piece.left;
      context.lineTo(0, h * 0.5 + neckSize);
      context.bezierCurveTo(
        -tabSize * dir * 0.2, h * 0.5 + neckSize,
        -tabSize * dir * 0.6, h * 0.5 + tabSize * 0.8,
        -tabSize * dir * 0.9, h * 0.5 + tabSize * 0.8
      );
      context.arc(-tabSize * dir * 0.9, h * 0.5, tabSize * 0.8, Math.PI / 2, -Math.PI / 2, dir < 0);
      context.bezierCurveTo(
        -tabSize * dir * 0.6, h * 0.5 - tabSize * 0.8,
        -tabSize * dir * 0.2, h * 0.5 - neckSize,
        0, h * 0.5 - neckSize
      );
    }
    context.lineTo(0, r);
    context.quadraticCurveTo(0, 0, r, 0);

    context.closePath();
    context.fillShape(shape);
  };

  return (
    <Shape
      ref={shapeRef}
      x={piece.x + offsetX}
      y={piece.y + offsetY}
      draggable={isDraggable}
      scaleX={isDragging ? 1.05 : 1}
      scaleY={isDragging ? 1.05 : 1}
      onDragStart={(e) => {
        if (isDraggable) {
          e.target.moveToTop();
          setIsDragging(true);
        }
      }}
      onDragEnd={(e) => {
        setIsDragging(false);
        onDragEnd(piece.id, e.target.x() - offsetX, e.target.y() - offsetY);
      }}
      onMouseEnter={() => {
        if (isDraggable) {
          const container = shapeRef.current.getStage().container();
          container.style.cursor = 'grab';
        }
      }}
      onMouseLeave={() => {
        if (isDraggable) {
          const container = shapeRef.current.getStage().container();
          container.style.cursor = 'default';
        }
      }}
      sceneFunc={drawPieceShape}
      fillPatternImage={img}
      fillPatternScale={{
        x: boardDimensions.width / imgDimensions.width,
        y: boardDimensions.height / imgDimensions.height,
      }}
      fillPatternOffset={{
        x: (piece.col * imgDimensions.width) / (boardDimensions.width / pieceWidth),
        y: (piece.row * imgDimensions.height) / (boardDimensions.height / pieceHeight),
      }}
      shadowColor="rgba(0, 0, 0, 0.4)"
      shadowBlur={piece.isPlaced ? 0 : (isDragging ? 25 : 10)}
      shadowOpacity={piece.isPlaced ? 0 : (isDragging ? 0.4 : 0.6)}
      shadowOffset={isDragging ? { x: 10, y: 10 } : { x: 2, y: 2 }}
      perfectDrawEnabled={false} // Improves performance during drag
    />
  );
};
