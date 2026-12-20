fn describe(count: usize) -> String {
    if count == 1 {
        "one item"
    } else {
        format!("{} items", count)
    }
}

fn main() {
    println!("{}", describe(1));
    println!("{}", describe(3));
}
