from PIL import Image, ImageDraw

# Load the original logo
logo = Image.open('/home/ubuntu/sales-tracker/client/public/images/logo.png')

# Create sizes for favicon
sizes = [16, 32, 48, 64, 128, 256]

# Create dark background favicon
for size in sizes:
    # Create dark background (slate-800 color: #1e293b)
    dark_bg = Image.new('RGBA', (size, size), (30, 41, 59, 255))
    
    # Resize logo to fit with padding
    logo_size = int(size * 0.75)  # 75% of the icon size
    logo_resized = logo.resize((logo_size, logo_size), Image.Resampling.LANCZOS)
    
    # Calculate position to center the logo
    offset = (size - logo_size) // 2
    
    # Paste logo onto dark background
    dark_bg.paste(logo_resized, (offset, offset), logo_resized if logo_resized.mode == 'RGBA' else None)
    
    # Save as PNG
    dark_bg.save(f'/home/ubuntu/sales-tracker/client/public/favicon-{size}.png', 'PNG')

# Create main favicon.png (32x32)
size = 32
dark_bg = Image.new('RGBA', (size, size), (30, 41, 59, 255))
logo_size = int(size * 0.75)
logo_resized = logo.resize((logo_size, logo_size), Image.Resampling.LANCZOS)
offset = (size - logo_size) // 2
dark_bg.paste(logo_resized, (offset, offset), logo_resized if logo_resized.mode == 'RGBA' else None)
dark_bg.save('/home/ubuntu/sales-tracker/client/public/favicon.png', 'PNG')

# Create apple-touch-icon (180x180)
size = 180
dark_bg = Image.new('RGBA', (size, size), (30, 41, 59, 255))
logo_size = int(size * 0.75)
logo_resized = logo.resize((logo_size, logo_size), Image.Resampling.LANCZOS)
offset = (size - logo_size) // 2
dark_bg.paste(logo_resized, (offset, offset), logo_resized if logo_resized.mode == 'RGBA' else None)
dark_bg.save('/home/ubuntu/sales-tracker/client/public/apple-touch-icon.png', 'PNG')

print("Dark favicons created successfully!")
