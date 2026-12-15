import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import javax.imageio.ImageIO;
import javax.swing.text.rtf.RTFEditorKit;
import org.apache.poi.hwpf.HWPFDocument;
import org.apache.poi.hwpf.extractor.WordExtractor;
import org.apache.poi.hslf.usermodel.HSLFSlideShow;
import org.apache.poi.hslf.usermodel.HSLFTextParagraph;
import org.apache.poi.hssf.usermodel.HSSFWorkbook;
import org.apache.poi.ss.usermodel.DataFormatter;

/** Read legacy binary Office documents offline without OLE activation, macros or formula evaluation. */
public final class PicoOffice {
    private final Path file;
    private final StringBuilder out = new StringBuilder();
    private int images;
    private int unsupported;

    private PicoOffice(Path p) { this.file = p; }
    private void append(String s) throws IOException {
        if (s != null) out.append(s);
        if (out.length() > 1_200_000) throw new IOException("size");
    }

    private void image(byte[] bytes) throws IOException {
        if (bytes == null || bytes.length == 0) return;
        if (images >= 20 || bytes.length > 64 * 1024 * 1024) throw new IOException("size");
        try (var stream = ImageIO.createImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(stream);
            if (!readers.hasNext()) { unsupported++; return; }
            var reader = readers.next();
            try {
                reader.setInput(stream, true, true);
                int width = reader.getWidth(0);
                int height = reader.getHeight(0);
                if (width < 8 || height < 8) return;
                if ((long)width * height > 40_000_000) throw new IOException("size");
                var params = reader.getDefaultReadParam();
                int n = Math.max(1, Math.max((width+3199)/3200, (height+4799)/4800));
                params.setSourceSubsampling(n,n,0,0);
                var pic = reader.read(0,params);
                String name = file.getFileName().toString().split("\\.")[0]+"-"+(++images)+".png";
                try (var dest = Files.newOutputStream(file.resolveSibling(name),StandardOpenOption.CREATE_NEW)) {
                    if (!ImageIO.write(pic,"png",dest)) throw new IOException("image");
                }
            } finally { reader.dispose(); }
        }
    }

    private void read(String kind) throws Exception {
        ImageIO.setUseCache(false);
        try (var input = Files.newInputStream(file)) {
            switch (kind) {
                case "doc" -> {
                    try (var doc = new HWPFDocument(input); var reader = new WordExtractor(doc)) {
                        append(reader.getText());
                        for (var pic : doc.getPicturesTable().getAllPictures()) image(pic.getContent());
                    }
                }
                case "ppt" -> {
                    try (var deck = new HSLFSlideShow(input)) {
                        int index = 0;
                        for (var slide : deck.getSlides()) {
                            append("第 " + (++index) + " 页\n");
                            for (var group : slide.getTextParagraphs()) {
                                append(HSLFTextParagraph.getText(group));
                                append("\n");
                            }
                        }
                        for (var pic : deck.getPictureData()) image(pic.getData());
                    }
                }
                case "xls" -> {
                    try (var book = new HSSFWorkbook(input)) {
                        var fmt = new DataFormatter(Locale.ROOT);
                        fmt.setUseCachedValuesForFormulaCells(true);
                        int count = 0;
                        for (int index=0; index < book.getNumberOfSheets(); index++) {
                            if (book.isSheetHidden(index) || book.isSheetVeryHidden(index)) continue;
                            var sheet = book.getSheetAt(index);
                            append("工作表 " + sheet.getSheetName()+"\n");
                            for (var row : sheet) {
                                for (int i=0; i<row.getLastCellNum(); i++) {
                                    if (++count > 1_000_000) throw new IOException("size");
                                    if (i>0) append("\t");
                                    append(fmt.formatCellValue(row.getCell(i)));
                                }
                                append("\n");
                            }
                        }
                        for (var pic : book.getAllPictures()) image(pic.getData());
                    }
                }
                case "rtf" -> {
                    var kit = new RTFEditorKit();
                    var doc = kit.createDefaultDocument();
                    kit.read(input,doc,0);
                    append(doc.getText(0,doc.getLength()));
                }
                default -> throw new IOException("format");
            }
        }
        if (out.toString().isBlank() && images==0) throw new IOException("empty");
        // A fixed frame separates text from the number of generated previews.
        System.out.write(("\nPICO-OFFICE "+images+" "+unsupported+"\n"+out).getBytes(StandardCharsets.UTF_8));
    }
    public static void main(String[] args) throws Exception {
        Path path=Path.of(args[0]);
        if (!path.getFileName().toString().matches("source-[0-9]+\\.[a-z0-9]+") ||
            !Files.isRegularFile(path,LinkOption.NOFOLLOW_LINKS) || Files.size(path)>64*1024*1024) throw new IOException("input");
        new PicoOffice(path).read(args[1]);
    }
}
