fn main() {
    // Compiled guest code goes into the module's own function table.
    println!("cargo:rustc-link-arg=--export-table");
    println!("cargo:rustc-link-arg=--growable-table");
}
