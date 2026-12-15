// Generate the plugin mark from three branching paths and an open ring.
import AppKit
let side = 1024
let image = NSBitmapImageRep(bitmapDataPlanes:nil,pixelsWide:side,pixelsHigh:side,bitsPerSample:8,samplesPerPixel:4,hasAlpha:true,isPlanar:false,colorSpaceName:.deviceRGB,bytesPerRow:0,bitsPerPixel:0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep:image)
NSColor(srgbRed:0.025,green:0.13,blue:0.15,alpha:1).setFill()
NSBezierPath(rect:NSMakeRect(0,0,1024,1024)).fill()
let ink = NSColor(srgbRed:0.91,green:0.99,blue:0.95,alpha:1)
let mint = NSColor(srgbRed:0.28,green:0.93,blue:0.72,alpha:1)
let ring = NSBezierPath()
ring.appendArc(withCenter:NSMakePoint(439,512),radius:269,startAngle:54,endAngle:306)
ring.lineWidth=90
ring.lineCapStyle = .round
ink.setStroke()
ring.stroke()
for n in [-1.0,0.0,1.0] {
    let y = 512 + 208*n
    let x = n == 0 ? 851.0 : 771.0
    let branch=NSBezierPath()
    branch.move(to:NSMakePoint(418,512))
    branch.curve(to:NSMakePoint(x,y),controlPoint1:NSMakePoint(605,512),controlPoint2:NSMakePoint(x-155,y))
    branch.lineWidth=64
    branch.lineCapStyle = .round
    mint.setStroke()
    branch.stroke()
    mint.setFill()
    NSBezierPath(ovalIn:NSMakeRect(x-59,y-59,118,118)).fill()
}
try image.representation(using:.png,properties:[:])!.write(to:URL(fileURLWithPath:".claude-plugin/icon.png"))
