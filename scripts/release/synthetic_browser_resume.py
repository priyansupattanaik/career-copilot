"""Generate synthetic resume fixtures for disposable browser verification."""
from pathlib import Path
import sys

from docx import Document
from reportlab.pdfgen.canvas import Canvas

lines = [
    "Robin Sample", "robin@example.test", "Summary",
    "Software engineer building reliable data services.",
    "Experience", "Responsible for building Python services for inventory reporting.",
    "Maintained SQL queries and automated integration tests.",
    "Projects", "Created a Python reporting tool backed by SQL.",
    "Skills", "Python", "SQL", "Git",
    "Education", "Bachelor of Science in Computer Science",
]

if __name__ == "__main__":
    directory = Path(sys.argv[1])
    directory.mkdir(parents=True, exist_ok=True)
    doc = Document()
    pdf = Canvas(str(directory / "sample.pdf"))
    for index, line in enumerate(lines):
        doc.add_paragraph(line)
        pdf.drawString(54, 775 - index * 18, line)
    pdf.save()
    doc.save(directory / "sample.docx")
